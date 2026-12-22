#!/usr/bin/env node
/**
 * 2b-fetch-places-reviews.mjs
 * Fetches supplemental public reviews (up to 5 per store) via Google Places API (New)
 * for all discovered outlets not already deep-scraped by Apify.
 * Saves to raw/places-reviews.json.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'raw');
const STORES_PATH = path.join(RAW_DIR, 'stores-discovered.json');
const APIFY_PATH = path.join(RAW_DIR, 'apify-reviews.json');
const OUT_PATH = path.join(RAW_DIR, 'places-reviews.json');

const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
}

const API_KEY = process.env.GOOGLE_PLACES_API_KEY;
if (!API_KEY) {
  console.error('Missing GOOGLE_PLACES_API_KEY');
  process.exit(1);
}

async function fetchPlaceReviews(placeId) {
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=en`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'X-Goog-Api-Key': API_KEY,
          'X-Goog-FieldMask': 'reviews',
        },
      });
      if (!res.ok) {
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
          continue;
        }
        return [];
      }
      const data = await res.json();
      const reviews = Array.isArray(data.reviews) ? data.reviews : [];
      return reviews
        .map((r) => ({
          stars: typeof r.rating === 'number' ? r.rating : null,
          date: r.publishTime ? String(r.publishTime).slice(0, 10) : null,
          text: String(r.text?.text || r.originalText?.text || '').replace(/\s+/g, ' ').trim(),
          owner_reply: null, // Google Places API (New) does not expose owner replies
          source: 'places_api',
        }))
        .filter((r) => r.stars !== null && r.text.length > 0);
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return [];
}

async function main() {
  const discovered = JSON.parse(fs.readFileSync(STORES_PATH, 'utf8'));
  const apify = fs.existsSync(APIFY_PATH) ? JSON.parse(fs.readFileSync(APIFY_PATH, 'utf8')) : { byPid: {} };
  const existing = fs.existsSync(OUT_PATH) ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) : {};

  const targets = discovered.stores.filter(
    (s) => (s.total_review_count || 0) >= 1 && !apify.byPid?.[s.place_id] && !existing[s.place_id]
  );

  console.log(`Fetching Places API (New) reviews for ${targets.length} remaining stores...`);
  let idx = 0;
  let totalRevs = 0;
  const concurrency = 12;

  async function worker() {
    while (idx < targets.length) {
      const cur = idx++;
      const s = targets[cur];
      const revs = await fetchPlaceReviews(s.place_id);
      existing[s.place_id] = revs;
      totalRevs += revs.length;
      if ((cur + 1) % 100 === 0 || cur === targets.length - 1) {
        console.log(`  [${cur + 1}/${targets.length}] fetched ${totalRevs} written reviews so far`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  fs.writeFileSync(OUT_PATH, JSON.stringify(existing));
  console.log(`Done! Saved Places API reviews for ${Object.keys(existing).length} stores (${totalRevs} written reviews).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
