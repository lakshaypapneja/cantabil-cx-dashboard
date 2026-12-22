#!/usr/bin/env node
/**
 * 3-build-stores-json.mjs
 * Builds data/stores.json from raw/stores-discovered.json and raw/apify-reviews.json.
 *
 * Enforces:
 *  - Deterministic city/state normalization and city_tier assignment from data/city-tiers.json
 *  - Up to 300 most recent written reviews per outlet (non-empty text only)
 *  - Eligibility threshold: >= 30 written reviews to enter any average, rank, or comparison
 *  - Transparent multi-label complaint theme tagging on 1-2 star written reviews
 *  - Clean JSON output where every metric on index.html is directly traceable to stores.json
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'raw');
const DATA_DIR = path.join(ROOT, 'data');

const TIERS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'city-tiers.json'), 'utf8'));
const METRO_SET = new Set(TIERS.metro.map((c) => c.toLowerCase()));
const TIER2_SET = new Set(TIERS.tier_2.map((c) => c.toLowerCase()));

const EXTRA_STATE_FIX = {
  'महाराष्ट्र': 'Maharashtra',
  'उत्तर प्रदेश': 'Uttar Pradesh',
  'राजस्थान': 'Rajasthan',
  'गुजरात': 'Gujarat',
  'हरियाणा': 'Haryana',
  'पंजाब': 'Punjab',
  'दिल्ली': 'Delhi',
  'मध्य प्रदेश': 'Madhya Pradesh',
  'बिहार': 'Bihar',
};

const EXTRA_CITY_FIX = {
  'पुणे': 'Pune',
  'मुंबई': 'Mumbai',
  'नागपुर': 'Nagpur',
  'नाशिक': 'Nashik',
  'जयपुर': 'Jaipur',
  'लखनऊ': 'Lucknow',
  'नई दिल्ली': 'Delhi',
  'दिल्ली': 'Delhi',
  'गुरुग्राम': 'Gurugram',
  'नोएडा': 'Noida',
  'अहमदाबाद': 'Ahmedabad',
  'सूरत': 'Surat',
  'इंदौर': 'Indore',
  'भोपाल': 'Bhopal',
  'उदयपुर': 'Udaipur',
  'जोधपुर': 'Jodhpur',
  'जालंधर': 'Jalandhar',
  'लुधियाना': 'Ludhiana',
  'अमृतसर': 'Amritsar',
  'चंडीगढ़': 'Chandigarh',
  'पटना': 'Patna',
  'अकोला': 'Akola',
  'अमरावती': 'Amravati',
  'कोल्हापुर': 'Kolhapur',
  'सोलापुर': 'Solapur',
};

// Transparent regex rules for 1-2 star written review complaint themes
const THEME_DEFS = [
  {
    id: 'stock_size',
    label: 'Stock & Size Availability',
    group: 'stock_size',
    description: 'Missing sizes, out-of-stock SKUs, limited collection/variety, old or outdated stock.',
    regex: /\b(size|sizes|sizing|out of stock|no stock|less stock|limited stock|stock not|not available|unavailable|collection|variety|varieties|options|outdated|old stock|old design|fresh stock|new arrival|xl|xxl|xxxl|2xl|3xl|small size|medium size|large size|slim fit|regular fit|fitting issue|doesn't fit|no choice|less choice|very less|shortage)\b/i,
  },
  {
    id: 'staff_conduct',
    label: 'Staff Conduct & Service',
    group: 'staff_billing',
    description: 'Rude, arrogant, unhelpful, or inattentive store staff or manager behaviour.',
    regex: /\b(staff|salesman|salesmen|salesperson|sales girl|sales boy|employee|employees|manager|behaviour|behavior|rude|arrogant|attitude|unprofessional|misbehav|disrespect|unhelpful|ignor|lazy|worst service|poor service|bad service|pathetic service|hospitality|talk properly|manner|manners|customer service|attending|attention)\b/i,
  },
  {
    id: 'billing_offers',
    label: 'Billing, Pricing & Offers',
    group: 'staff_billing',
    description: 'Billing errors, slow checkout, misleading buy-X-get-Y offers, discount disputes, or overpricing.',
    regex: /\b(bill|billing|cashier|counter|invoice|receipt|overcharg|overpriced|expensive|price|prices|pricing|mrp|costly|discount|offer|offers|scheme|coupon|voucher|gst|tax|cheat|cheating|fraud|scam|mislead|fake discount|buy \d|free|payment|card|upi|refund|charge|charged|extra charge|carry bag)\b/i,
  },
  {
    id: 'quality_fabric',
    label: 'Fabric & Product Quality',
    group: 'other',
    description: 'Poor fabric quality, color fading, stitching defects, tearing, or damaged garments.',
    regex: /\b(quality|fabric|cloth|material|stitch|stitching|torn|tear|defect|defective|damage|damaged|color|colour|fade|faded|fading|shrink|shrunk|wash|washed|zip|zipper|button|buttons|cheap quality|low quality|poor quality|bad quality|worst quality|duplicate|third class|substandard|wear and tear)\b/i,
  },
  {
    id: 'exchange_returns',
    label: 'Exchange, Return & Alteration',
    group: 'other',
    description: 'Refused or difficult exchanges/returns, delayed or poor tailoring/alteration.',
    regex: /\b(exchange|return|replace|replacement|alter|alteration|tailor|tailoring|fitting|policy|credit note|no refund|won't exchange|not exchange|denied|refused)\b/i,
  },
  {
    id: 'store_ambience',
    label: 'Store Ambience & Trial Rooms',
    group: 'other',
    description: 'AC not working, cramped or dirty trial rooms, lighting, or cluttered display.',
    regex: /\b(ac |air condition|a\/c|hot inside|suffocat|trial room|changing room|dirty|unclean|smell|lighting|display|messy|congested|parking|ambience|ambiance|ventilation)\b/i,
  },
];

function cleanState(s) {
  const t = (s || '').trim();
  return EXTRA_STATE_FIX[t] || t || 'Unknown';
}

function cleanCity(c, address) {
  let t = (c || '').trim();
  if (EXTRA_CITY_FIX[t]) t = EXTRA_CITY_FIX[t];
  // If non-ASCII remains, try extracting English city from address
  if (/[^\x00-\x7F]/.test(t) && address) {
    const parts = address.split(',').map((p) => p.trim());
    for (let i = parts.length - 3; i >= 0; i--) {
      if (parts[i] && /^[\x20-\x7E]+$/.test(parts[i]) && !/^\d{6}$/.test(parts[i])) {
        t = parts[i].replace(/\d{6}/g, '').trim();
        break;
      }
    }
  }
  return t || 'Unknown';
}

function classifyTier(city) {
  const key = (city || '').toLowerCase();
  if (METRO_SET.has(key)) return 'metro';
  if (TIER2_SET.has(key)) return 'tier-2';
  return 'tier-3';
}

function dedupeWrittenReviews(rawReviews) {
  const seen = new Set();
  const out = [];
  for (const r of rawReviews || []) {
    const text = String(r.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const stars = Number(r.stars);
    if (!Number.isFinite(stars) || stars < 1 || stars > 5) continue;
    const date = r.date || null;
    const key = `${date || 'nd'}|${stars}|${text.toLowerCase().slice(0, 70)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      stars,
      date,
      text,
      owner_reply: r.owner_reply === null || r.owner_reply === undefined ? null : Boolean(r.owner_reply),
    });
  }
  out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return out.slice(0, 300);
}

function tagThemes(text) {
  const matched = [];
  for (const def of THEME_DEFS) {
    if (def.regex.test(text)) matched.push(def.id);
  }
  return matched;
}

function pickQuotedReviews(lowReviews, maxQuotes = 5) {
  // Prefer substantive, informative 1-2 star reviews (length 45..420 chars, newest first)
  const scored = lowReviews
    .filter((r) => r.text.length >= 25)
    .map((r) => {
      const lenScore = r.text.length >= 60 && r.text.length <= 360 ? 2 : 1;
      const themeScore = tagThemes(r.text).length > 0 ? 2 : 0;
      const starScore = r.stars === 1 ? 1 : 0;
      return { r, score: lenScore + themeScore + starScore };
    })
    .sort((a, b) => b.score - a.score || (b.r.date || '').localeCompare(a.r.date || ''));

  return scored.slice(0, maxQuotes).map(({ r }) => ({
    stars: r.stars,
    date: r.date,
    owner_reply: r.owner_reply,
    themes: tagThemes(r.text),
    text: r.text.length > 340 ? r.text.slice(0, 337).trim() + '…' : r.text,
  }));
}

function round(val, digits = 4) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const p = 10 ** digits;
  return Math.round(val * p) / p;
}

function main() {
  const discovered = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'stores-discovered.json'), 'utf8'));
  const scraped = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'apify-reviews.json'), 'utf8'));
  const placesPath = path.join(RAW_DIR, 'places-reviews.json');
  const placesByPid = fs.existsSync(placesPath) ? JSON.parse(fs.readFileSync(placesPath, 'utf8')) : {};

  const byPid = scraped.byPid || {};
  const storesOut = [];

  for (const s of discovered.stores) {
    const state = cleanState(s.state);
    const city = cleanCity(s.city, s.address);
    const city_tier = classifyTier(city);

    const hasApify = Array.isArray(byPid[s.place_id]) && byPid[s.place_id].length > 0;
    const rawList = hasApify ? byPid[s.place_id] : (placesByPid[s.place_id] || []);
    const review_source = hasApify ? 'apify_google_maps' : (rawList.length > 0 ? 'places_api' : 'none');

    const writtenReviews = dedupeWrittenReviews(rawList);
    const writtenCount = writtenReviews.length;
    const eligible = writtenCount >= 30;

    const writtenSum = writtenReviews.reduce((acc, r) => acc + r.stars, 0);
    const writtenAvg = writtenCount > 0 ? round(writtenSum / writtenCount, 2) : null;

    const lowReviews = writtenReviews.filter((r) => r.stars <= 2);
    const lowCount = lowReviews.length;
    const lowWithReplyFlag = lowReviews.filter((r) => r.owner_reply !== null);
    const lowUnansweredCount = lowWithReplyFlag.filter((r) => r.owner_reply === false).length;
    const allWithReplyFlag = writtenReviews.filter((r) => r.owner_reply !== null);
    const ownerReplyCount = allWithReplyFlag.filter((r) => r.owner_reply === true).length;

    const themeCounts = {
      stock_size: 0,
      staff_conduct: 0,
      billing_offers: 0,
      staff_and_billing: 0,
      quality_fabric: 0,
      exchange_returns: 0,
      store_ambience: 0,
      untagged: 0,
    };

    for (const r of lowReviews) {
      const tags = tagThemes(r.text);
      if (tags.length === 0) {
        themeCounts.untagged++;
      } else {
        for (const t of tags) themeCounts[t]++;
        if (tags.includes('staff_conduct') || tags.includes('billing_offers')) {
          themeCounts.staff_and_billing++;
        }
      }
    }

    storesOut.push({
      place_id: s.place_id,
      name: s.name,
      address: s.address,
      city,
      state,
      city_tier,
      lat: s.lat,
      lng: s.lng,
      maps_url: s.maps_url,
      rating: s.rating,
      total_review_count: s.total_review_count || 0,
      review_source,
      written_review_count: writtenCount,
      written_avg_rating: writtenAvg,
      eligible,
      low_star_count: lowCount,
      low_star_share: writtenCount > 0 ? round(lowCount / writtenCount, 4) : null,
      low_star_reply_known_count: lowWithReplyFlag.length,
      low_star_unanswered_count: lowWithReplyFlag.length > 0 ? lowUnansweredCount : null,
      low_star_unanswered_share: lowWithReplyFlag.length > 0 ? round(lowUnansweredCount / lowWithReplyFlag.length, 4) : null,
      owner_reply_count: allWithReplyFlag.length > 0 ? ownerReplyCount : null,
      owner_reply_rate: allWithReplyFlag.length > 0 ? round(ownerReplyCount / allWithReplyFlag.length, 4) : null,
      themes: themeCounts,
      quoted_low_reviews: pickQuotedReviews(lowReviews, 5),
    });
  }

  // Sort deterministically: eligible first, then by rating asc/desc or total_review_count desc
  storesOut.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.written_review_count - a.written_review_count));

  const eligibleStores = storesOut.filter((s) => s.eligible);
  const lowDataStores = storesOut.filter((s) => !s.eligible);

  const output = {
    meta: {
      title: 'Cantabil Store Review Audit - India',
      scrape_date: scraped.scrape_date || new Date().toISOString().slice(0, 10),
      reference_footprint: {
        outlets: 652,
        cities: 308,
        states: 21,
        as_of: '2026-03-31',
      },
      discovered_outlets: storesOut.length,
      discovered_cities: new Set(storesOut.map((s) => s.city)).size,
      discovered_states: new Set(storesOut.map((s) => s.state)).size,
      eligible_outlets: eligibleStores.length,
      low_data_outlets: lowDataStores.length,
      min_written_reviews_threshold: 30,
      review_sample_cap: 300,
      total_written_reviews_scraped: storesOut.reduce((a, s) => a + s.written_review_count, 0),
      eligible_written_reviews: eligibleStores.reduce((a, s) => a + s.written_review_count, 0),
      city_tier_rule: {
        file: 'data/city-tiers.json',
        version: TIERS.version,
        summary: TIERS.rule_summary,
        metro_count: TIERS.metro.length,
        tier_2_count: TIERS.tier_2.length,
      },
      theme_rules: THEME_DEFS.map(({ id, label, group, description }) => ({ id, label, group, description })),
    },
    stores: storesOut,
  };

  fs.writeFileSync(path.join(DATA_DIR, 'stores.json'), JSON.stringify(output, null, 2));

  // Print audit summary for verification
  const byTier = {};
  for (const tier of ['metro', 'tier-2', 'tier-3']) {
    const arr = eligibleStores.filter((s) => s.city_tier === tier);
    const ratings = arr.map((s) => s.rating).filter((x) => typeof x === 'number').sort((a, b) => a - b);
    const avg = ratings.reduce((a, x) => a + x, 0) / (ratings.length || 1);
    const med = ratings.length % 2 === 1 ? ratings[(ratings.length - 1) / 2] : (ratings[ratings.length / 2 - 1] + ratings[ratings.length / 2]) / 2;
    const wRevs = arr.reduce((a, s) => a + s.written_review_count, 0);
    const low = arr.reduce((a, s) => a + s.low_star_count, 0);
    const lowUn = arr.reduce((a, s) => a + s.low_star_unanswered_count, 0);
    const rep = arr.reduce((a, s) => a + s.owner_reply_count, 0);
    const stock = arr.reduce((a, s) => a + s.themes.stock_size, 0);
    const sb = arr.reduce((a, s) => a + s.themes.staff_and_billing, 0);
    byTier[tier] = {
      eligible: arr.length,
      avg_rating: Number(avg.toFixed(2)),
      median_rating: Number(med.toFixed(2)),
      written_reviews: wRevs,
      low_star_pct: Number(((low / (wRevs || 1)) * 100).toFixed(1)),
      unanswered_low_pct: Number(((lowUn / (low || 1)) * 100).toFixed(1)),
      reply_rate_pct: Number(((rep / (wRevs || 1)) * 100).toFixed(1)),
      stock_size_of_low_pct: Number(((stock / (low || 1)) * 100).toFixed(1)),
      staff_billing_of_low_pct: Number(((sb / (low || 1)) * 100).toFixed(1)),
    };
  }

  console.log('\nBuilt data/stores.json successfully!');
  console.log('Meta:', JSON.stringify(output.meta, null, 2));
  console.log('\nTier Breakdown (eligible >= 30 written reviews):');
  console.table(byTier);
}

main();
