#!/usr/bin/env node
/**
 * 2-scrape-reviews.mjs
 * Scrapes recent written reviews per Cantabil outlet using Apify
 * compass/google-maps-reviews-scraper (reviewsSort='newest', personalData=false).
 *
 * Uses active non-CUSTOM Apify tokens (which allow public Actors), stratifies
 * the scrape queue across lowest-rated, highest-rated, and round-robin
 * Tier-3 / Tier-2 / Metro stores with >= 45 total ratings so the available
 * Apify budget maximizes stores clearing the 30+ written-review threshold.
 * Checkpoints after every chunk to raw/apify-reviews.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'raw');
const STORES_PATH = path.join(RAW_DIR, 'stores-discovered.json');
const CHECKPOINT_PATH = path.join(RAW_DIR, 'apify-reviews.json');

// Load .env
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
}

const MAX_REVIEWS = Number(process.env.MAX_REVIEWS || 55);
const CHUNK_SIZE = Number(process.env.CHUNK_SIZE || 18);

async function curlJson(url, { method = 'GET', body = null, timeoutSec = 90 } = {}) {
  const args = ['-4', '-sS', '--max-time', String(timeoutSec), '-X', method];
  let tmpFile = null;
  if (body !== null) {
    tmpFile = path.join(RAW_DIR, `.req-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(body));
    args.push('-H', 'Content-Type: application/json', '--data-binary', `@${tmpFile}`);
  }
  args.push(url);
  try {
    const { stdout } = await execFileAsync('curl', args, { maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(stdout);
  } finally {
    if (tmpFile && fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

async function getTokenInfo(token) {
  try {
    const [u, l] = await Promise.all([
      curlJson(`https://api.apify.com/v2/users/me?token=${encodeURIComponent(token)}`, { timeoutSec: 20 }),
      curlJson(`https://api.apify.com/v2/users/me/limits?token=${encodeURIComponent(token)}`, { timeoutSec: 20 }),
    ]);
    const plan = u.data?.plan?.id || 'UNKNOWN';
    const uid = u.data?.id || token.slice(-6);
    const rem = (l.data?.limits?.maxMonthlyUsageUsd ?? 0) - (l.data?.current?.monthlyUsageUsd ?? 0);
    return { token, plan, uid, rem };
  } catch {
    return { token, plan: 'ERROR', uid: token.slice(-6), rem: 0 };
  }
}

async function getRemainingUsd(token) {
  try {
    const l = await curlJson(`https://api.apify.com/v2/users/me/limits?token=${encodeURIComponent(token)}`, { timeoutSec: 20 });
    return (l.data?.limits?.maxMonthlyUsageUsd ?? 0) - (l.data?.current?.monthlyUsageUsd ?? 0);
  } catch {
    return 0;
  }
}

function isoDateOnly(val) {
  if (!val) return null;
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const ts = Date.parse(s);
  if (!Number.isNaN(ts)) return new Date(ts).toISOString().slice(0, 10);
  return null;
}

async function runApifyChunk(token, chunk, label) {
  const startUrls = chunk.map((s) => ({
    url: s.maps_url || `https://www.google.com/maps/place/?q=place_id:${s.place_id}`,
    userData: { place_id: s.place_id },
  }));

  const input = {
    startUrls,
    maxReviews: MAX_REVIEWS,
    reviewsSort: 'newest',
    language: 'en',
    personalData: false,
  };

  console.log(`[Apify ${label}] Starting ${chunk.length} stores (maxReviews=${MAX_REVIEWS})...`);
  const started = await curlJson(
    `https://api.apify.com/v2/acts/compass~google-maps-reviews-scraper/runs?token=${encodeURIComponent(token)}`,
    { method: 'POST', body: input, timeoutSec: 45 }
  );
  const runData = started.data;
  if (!runData?.id) {
    throw new Error(`Apify ${label} start failed: ${JSON.stringify(started).slice(0, 200)}`);
  }

  const runId = runData.id;
  const datasetId = runData.defaultDatasetId;
  let status = runData.status;
  let usageUsd = 0;
  const t0 = Date.now();

  while (status === 'READY' || status === 'RUNNING') {
    if (Date.now() - t0 > 12 * 60 * 1000) throw new Error(`Apify ${label} timed out`);
    await new Promise((r) => setTimeout(r, 6000));
    try {
      const cj = await curlJson(`https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(token)}`, { timeoutSec: 30 });
      status = cj.data?.status || status;
      usageUsd = cj.data?.usageTotalUsd || usageUsd;
    } catch {
      // retry next tick
    }
  }

  const items = await curlJson(
    `https://api.apify.com/v2/datasets/${datasetId}/items?clean=true&format=json&token=${encodeURIComponent(token)}`,
    { timeoutSec: 180 }
  );

  const byPid = {};
  const scrapedCounts = {};
  for (const s of chunk) {
    byPid[s.place_id] = [];
    scrapedCounts[s.place_id] = { total_scraped: 0, written_scraped: 0 };
  }

  const pidByUrl = new Map();
  const pidByCid = new Map();
  const getCid = (u) => (u ? String(u).match(/[?&]cid=(\d+)/i)?.[1] || null : null);
  for (const s of chunk) {
    if (s.maps_url) {
      pidByUrl.set(s.maps_url, s.place_id);
      const c = getCid(s.maps_url);
      if (c) pidByCid.set(c, s.place_id);
    }
  }

  let matchedTotal = 0;
  let matchedWritten = 0;
  for (const r of Array.isArray(items) ? items : []) {
    const pid =
      (r.placeId && byPid[r.placeId] ? r.placeId : null) ||
      (r.userData?.place_id && byPid[r.userData.place_id] ? r.userData.place_id : null) ||
      (r.url && pidByUrl.get(r.url)) ||
      (r.url && getCid(r.url) && pidByCid.get(getCid(r.url))) ||
      null;
    if (!pid || !byPid[pid]) continue;

    const stars = typeof r.stars === 'number' ? r.stars : (typeof r.rating === 'number' ? r.rating : null);
    if (stars === null) continue;

    matchedTotal++;
    scrapedCounts[pid].total_scraped++;

    const text = String(r.textTranslated || r.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const ownerReplyText = r.responseFromOwnerText ? String(r.responseFromOwnerText).replace(/\s+/g, ' ').trim() : '';
    byPid[pid].push({
      stars,
      date: isoDateOnly(r.publishedAtDate || r.publishAt),
      text,
      owner_reply: ownerReplyText.length > 0,
    });
    matchedWritten++;
    scrapedCounts[pid].written_scraped++;
  }

  const eligibleInChunk = Object.values(byPid).filter((arr) => arr.length >= 30).length;
  console.log(
    `[Apify ${label}] status=${status} | ${matchedWritten} written (${matchedTotal} total) | >=30w: ${eligibleInChunk}/${chunk.length} | $${usageUsd.toFixed(3)} in ${Math.round((Date.now() - t0) / 1000)}s`
  );
  return { byPid, scrapedCounts, usageUsd, status };
}

function buildStratifiedQueue(stores, alreadyScrapedSet) {
  const candidates = stores.filter((s) => (s.total_review_count || 0) >= 45 && !alreadyScrapedSet.has(s.place_id));
  const picked = [];
  const seen = new Set();
  const add = (s) => {
    if (!s || seen.has(s.place_id)) return;
    seen.add(s.place_id);
    picked.push(s);
  };

  // 1. Lowest-rated 28 stores (>= 50 reviews) so Bottom 20 is genuinely grounded across all 636 stores
  const lowRated = [...candidates]
    .filter((s) => typeof s.rating === 'number' && s.total_review_count >= 50)
    .sort((a, b) => a.rating - b.rating || b.total_review_count - a.total_review_count);
  for (const s of lowRated.slice(0, 28)) add(s);

  // 2. Highest-rated 26 stores (>= 60 reviews) so Top 20 is genuinely grounded across all 636 stores
  const highRated = [...candidates]
    .filter((s) => typeof s.rating === 'number' && s.total_review_count >= 60)
    .sort((a, b) => b.rating - a.rating || b.total_review_count - a.total_review_count);
  for (const s of highRated.slice(0, 26)) add(s);

  // 3. Round-robin across Tier-3, Tier-2, Metro sorted by total_review_count desc
  const byTier = {
    'tier-3': candidates.filter((s) => s.city_tier === 'tier-3' && !seen.has(s.place_id)).sort((a, b) => b.total_review_count - a.total_review_count),
    'tier-2': candidates.filter((s) => s.city_tier === 'tier-2' && !seen.has(s.place_id)).sort((a, b) => b.total_review_count - a.total_review_count),
    metro: candidates.filter((s) => s.city_tier === 'metro' && !seen.has(s.place_id)).sort((a, b) => b.total_review_count - a.total_review_count),
  };

  let addedAny = true;
  let i = 0;
  while (addedAny) {
    addedAny = false;
    for (const tier of ['tier-3', 'tier-2', 'metro']) {
      if (i < byTier[tier].length) {
        add(byTier[tier][i]);
        addedAny = true;
      }
    }
    i++;
  }
  return picked;
}

async function main() {
  const discovered = JSON.parse(fs.readFileSync(STORES_PATH, 'utf8'));
  const stores = discovered.stores;

  const allTokens = [
    ...new Set([
      ...(process.env.APIFY_TOKENS || '').split(','),
      ...(process.env.APIFY_FRESH_TOKEN || '').split(','),
    ].map((s) => s.trim()).filter(Boolean)),
  ];

  // Dedupe by Apify account uid and keep only non-CUSTOM plans with > $0.18 remaining
  const byUid = new Map();
  for (const tok of allTokens) {
    const info = await getTokenInfo(tok);
    if (info.plan !== 'CUSTOM' && info.plan !== 'ERROR' && info.rem >= 0.18) {
      byUid.set(info.uid, info);
    }
  }
  const activeTokens = [...byUid.values()].sort((a, b) => b.rem - a.rem);
  console.log(
    `Found ${activeTokens.length} active public-actor Apify accounts (total remaining: $${activeTokens.reduce((a, x) => a + x.rem, 0).toFixed(2)})`
  );
  if (activeTokens.length === 0) {
    console.error('No usable Apify accounts with balance >= $0.18.');
    process.exit(1);
  }

  let state = { byPid: {}, scrapedCounts: {}, usageUsd: 0, scrape_date: new Date().toISOString().slice(0, 10) };
  if (fs.existsSync(CHECKPOINT_PATH)) {
    state = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8'));
    if (!state.scrapedCounts) state.scrapedCounts = {};
  }

  const alreadySet = new Set(Object.keys(state.byPid));
  const pending = buildStratifiedQueue(stores, alreadySet);
  console.log(`Stratified queue: ${pending.length} stores (already cached: ${alreadySet.size})`);

  const chunks = [];
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    chunks.push(pending.slice(i, i + CHUNK_SIZE));
  }

  let chunkIdx = 0;
  async function worker(workerId) {
    const tokObj = activeTokens[workerId];
    while (true) {
      const rem = await getRemainingUsd(tokObj.token);
      if (rem < 0.15) {
        console.log(`[W${workerId + 1}] Account ${tokObj.uid} balance $${rem.toFixed(2)} < $0.15 — stopping worker.`);
        break;
      }
      const idx = chunkIdx++;
      if (idx >= chunks.length) break;
      const chunk = chunks[idx];
      const label = `W${workerId + 1} C${idx + 1}/${chunks.length}`;
      try {
        const res = await runApifyChunk(tokObj.token, chunk, label);
        Object.assign(state.byPid, res.byPid);
        Object.assign(state.scrapedCounts, res.scrapedCounts);
        state.usageUsd = (state.usageUsd || 0) + res.usageUsd;
        state.scrape_date = new Date().toISOString().slice(0, 10);
        fs.writeFileSync(CHECKPOINT_PATH, JSON.stringify(state));
        if (res.status !== 'SUCCEEDED') {
          console.log(`[W${workerId + 1}] Run status ${res.status}, checking remaining balance...`);
        }
      } catch (err) {
        console.error(`[W${workerId + 1}] Chunk ${idx + 1} error:`, err.message);
        if (/usage|limit|disabled|402|403/i.test(err.message)) break;
      }
    }
  }

  await Promise.all(activeTokens.map((_, i) => worker(i)));

  const totalStoresScraped = Object.keys(state.byPid).length;
  const totalWritten = Object.values(state.byPid).reduce((a, arr) => a + arr.length, 0);
  const eligible30 = Object.values(state.byPid).filter((arr) => arr.length >= 30).length;
  console.log(`\nScrape finished:`);
  console.log(`  Stores scraped: ${totalStoresScraped}`);
  console.log(`  Total written reviews: ${totalWritten}`);
  console.log(`  Stores with >= 30 written reviews: ${eligible30}`);
  console.log(`  Total Apify usage: $${(state.usageUsd || 0).toFixed(2)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
