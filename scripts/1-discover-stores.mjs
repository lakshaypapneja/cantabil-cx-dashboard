#!/usr/bin/env node
/**
 * 1-discover-stores.mjs
 * Exhaustively discovers Cantabil exclusive brand outlets across India via
 * Google Places API (New) Text Search ("Cantabil" and "Cantabil store")
 * across metro zones, Tier-2 cities, Tier-3 hubs, and all Indian states/UTs.
 *
 * Deduplicates by place_id, drops permanently closed and non-retail listings
 * (corporate offices, warehouses, factories), normalizes city/state, and
 * assigns city_tier deterministically from data/city-tiers.json.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'raw');
fs.mkdirSync(RAW_DIR, { recursive: true });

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

const API_KEY = process.env.GOOGLE_PLACES_API_KEY;
if (!API_KEY) {
  console.error('Missing GOOGLE_PLACES_API_KEY in .env');
  process.exit(1);
}

const TIERS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/city-tiers.json'), 'utf8'));
const METRO_SET = new Set(TIERS.metro.map((c) => c.toLowerCase()));
const TIER2_SET = new Set(TIERS.tier_2.map((c) => c.toLowerCase()));

// Comprehensive India-wide queries covering both "Cantabil" and "Cantabil store"
const QUERIES = [
  // Delhi NCR
  'Cantabil South Delhi India',
  'Cantabil West Delhi India',
  'Cantabil North Delhi India',
  'Cantabil East Delhi India',
  'Cantabil Central Delhi Connaught Place Karol Bagh India',
  'Cantabil Rohini Pitampura Dwarka Janakpuri Delhi India',
  'Cantabil store Delhi India',
  'Cantabil Gurugram Gurgaon India',
  'Cantabil Noida India',
  'Cantabil Greater Noida India',
  'Cantabil Ghaziabad Indirapuram Vaishali India',
  'Cantabil Faridabad India',

  // Haryana (major Cantabil stronghold)
  'Cantabil Haryana India',
  'Cantabil store Haryana India',
  'Cantabil Panipat Sonipat Karnal Kurukshetra India',
  'Cantabil Rohtak Hisar Bhiwani Jind Sirsa India',
  'Cantabil Ambala Yamunanagar Panchkula Kaithal India',
  'Cantabil Rewari Mahendragarh Palwal Bahadurgarh India',

  // Punjab & Chandigarh
  'Cantabil Punjab India',
  'Cantabil store Punjab India',
  'Cantabil Chandigarh Mohali Zirakpur Kharar India',
  'Cantabil Ludhiana Jalandhar Amritsar India',
  'Cantabil Patiala Bathinda Pathankot Hoshiarpur India',
  'Cantabil Moga Sangrur Barnala Firozpur Fazilka India',
  'Cantabil Phagwara Kapurthala Batala Gurdaspur Khanna India',

  // Uttar Pradesh (largest state footprint)
  'Cantabil Uttar Pradesh India',
  'Cantabil store Uttar Pradesh India',
  'Cantabil Lucknow India',
  'Cantabil Kanpur India',
  'Cantabil Agra Mathura Firozabad Aligarh India',
  'Cantabil Varanasi Prayagraj Mirzapur Jaunpur India',
  'Cantabil Meerut Muzaffarnagar Saharanpur Bijnor India',
  'Cantabil Bareilly Moradabad Rampur Shahjahanpur India',
  'Cantabil Gorakhpur Basti Deoria Azamgarh Ballia India',
  'Cantabil Jhansi Banda Orai Lalitpur Etawah India',
  'Cantabil Ayodhya Faizabad Sultanpur Rae Bareli Sitapur India',
  'Cantabil Bulandshahr Hapur Modinagar Shamli Baghpat India',

  // Rajasthan (stronghold)
  'Cantabil Rajasthan India',
  'Cantabil store Rajasthan India',
  'Cantabil Jaipur India',
  'Cantabil Jodhpur Udaipur Kota Ajmer India',
  'Cantabil Bikaner Alwar Bhilwara Sikar Pali India',
  'Cantabil Sri Ganganagar Hanumangarh Jhunjhunu Churu India',
  'Cantabil Bharatpur Sawai Madhopur Tonk Bundi Baran India',
  'Cantabil Chittorgarh Banswara Dungarpur Barmer Nagaur India',

  // Gujarat (stronghold)
  'Cantabil Gujarat India',
  'Cantabil store Gujarat India',
  'Cantabil Ahmedabad Gandhinagar India',
  'Cantabil Surat Navsari Valsad Vapi Bharuch India',
  'Cantabil Vadodara Anand Nadiad Godhra India',
  'Cantabil Rajkot Jamnagar Junagadh Bhavnagar Morbi India',
  'Cantabil Mehsana Palanpur Patan Himmatnagar Bhuj Gandhidham India',

  // Maharashtra & Goa
  'Cantabil Maharashtra India',
  'Cantabil store Maharashtra India',
  'Cantabil Mumbai India',
  'Cantabil Thane Navi Mumbai Kalyan Dombivli Mira Road Vasai India',
  'Cantabil Pune Pimpri Chinchwad India',
  'Cantabil Nagpur Amravati Akola Chandrapur Wardha India',
  'Cantabil Nashik Jalgaon Dhule Ahmednagar India',
  'Cantabil Aurangabad Chhatrapati Sambhajinagar Latur Nanded Parbhani India',
  'Cantabil Kolhapur Sangli Solapur Satara Ratnagiri India',
  'Cantabil Goa Panaji Margao Vasco Mapusa India',

  // Madhya Pradesh
  'Cantabil Madhya Pradesh India',
  'Cantabil store Madhya Pradesh India',
  'Cantabil Indore Ujjain Dewas Ratlam Mandsaur Neemuch India',
  'Cantabil Bhopal Vidisha Sehore Hoshangabad Betul India',
  'Cantabil Gwalior Morena Shivpuri Guna Datia India',
  'Cantabil Jabalpur Sagar Rewa Satna Katni Chhindwara Singrauli India',

  // Uttarakhand & Himachal Pradesh & J&K / Ladakh
  'Cantabil Uttarakhand India',
  'Cantabil Dehradun Haridwar Roorkee Rishikesh India',
  'Cantabil Haldwani Rudrapur Kashipur Nainital Almora Pithoragarh India',
  'Cantabil Himachal Pradesh India',
  'Cantabil Shimla Solan Baddi Mandi Kullu Kangra Dharamshala Hamirpur Una India',
  'Cantabil Jammu Kashmir India',
  'Cantabil Jammu Srinagar Udhampur Kathua Baramulla Anantnag Leh India',

  // Bihar & Jharkhand
  'Cantabil Bihar India',
  'Cantabil store Bihar India',
  'Cantabil Patna Muzaffarpur Gaya Bhagalpur Purnia Darbhanga India',
  'Cantabil Begusarai Katihar Ara Chapra Bihar Sharif Siwan Motihari India',
  'Cantabil Jharkhand India',
  'Cantabil Ranchi Jamshedpur Dhanbad Bokaro Hazaribagh Deoghar Giridih India',

  // Chhattisgarh & Odisha
  'Cantabil Chhattisgarh India',
  'Cantabil Raipur Bilaspur Durg Bhilai Korba Raigarh Jagdalpur Ambikapur India',
  'Cantabil Odisha India',
  'Cantabil Bhubaneswar Cuttack Rourkela Sambalpur Berhampur Balasore Puri India',

  // West Bengal & Sikkim & Northeast
  'Cantabil West Bengal India',
  'Cantabil store West Bengal India',
  'Cantabil Kolkata Howrah New Town Salt Lake India',
  'Cantabil Siliguri Durgapur Asansol Bardhaman Kharagpur Malda Haldia India',
  'Cantabil Assam Guwahati Dibrugarh Silchar Jorhat Tezpur Nagaon Tinsukia India',
  'Cantabil Northeast India Shillong Imphal Agartala Aizawl Dimapur Kohima Itanagar Gangtok',

  // South India (Karnataka, Telangana, AP, Tamil Nadu, Kerala, Puducherry)
  'Cantabil Bengaluru Bangalore India',
  'Cantabil Karnataka India',
  'Cantabil Mysuru Mangaluru Hubballi Dharwad Belagavi Kalaburagi Davanagere Bellary India',
  'Cantabil Hyderabad Secunderabad India',
  'Cantabil Telangana Warangal Karimnagar Nizamabad Khammam India',
  'Cantabil Andhra Pradesh Visakhapatnam Vijayawada Guntur Tirupati Rajahmundry Nellore Kurnool Kakinada India',
  'Cantabil Chennai Tamil Nadu India',
  'Cantabil Coimbatore Madurai Tiruchirappalli Salem Vellore Erode Tirunelveli Puducherry India',
  'Cantabil Kerala Kochi Thiruvananthapuram Kozhikode Thrissur Kannur Kollam India',
];

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.types',
  'places.primaryType',
  'places.googleMapsUri',
  'nextPageToken',
].join(',');

const CITY_NORMALIZATION = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  gurgaon: 'Gurugram',
  gurugram: 'Gurugram',
  'new delhi': 'Delhi',
  delhi: 'Delhi',
  'south delhi': 'Delhi',
  'north delhi': 'Delhi',
  'east delhi': 'Delhi',
  'west delhi': 'Delhi',
  'central delhi': 'Delhi',
  noida: 'Noida',
  'greater noida': 'Greater Noida',
  ghaziabad: 'Ghaziabad',
  faridabad: 'Faridabad',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  'navi mumbai': 'Navi Mumbai',
  thane: 'Thane',
  'mira bhayandar': 'Mira Bhayandar',
  'mira-bhayandar': 'Mira Bhayandar',
  'vasai-virar': 'Vasai-Virar',
  'vasai virar': 'Vasai-Virar',
  hyderabad: 'Hyderabad',
  secunderabad: 'Secunderabad',
  pune: 'Pune',
  'pimpri-chinchwad': 'Pimpri-Chinchwad',
  'pimpri chinchwad': 'Pimpri-Chinchwad',
  chennai: 'Chennai',
  madras: 'Chennai',
  kolkata: 'Kolkata',
  calcutta: 'Kolkata',
  howrah: 'Howrah',
  'new town': 'New Town',
  ahmedabad: 'Ahmedabad',
  gandhinagar: 'Gandhinagar',
  jaipur: 'Jaipur',
  lucknow: 'Lucknow',
  chandigarh: 'Chandigarh',
  mohali: 'Mohali',
  'sahibzada ajit singh nagar': 'Mohali',
  panchkula: 'Panchkula',
  zirakpur: 'Zirakpur',
  mysore: 'Mysuru',
  mysuru: 'Mysuru',
  mangalore: 'Mangaluru',
  mangaluru: 'Mangaluru',
  cochin: 'Kochi',
  ernakulam: 'Kochi',
  kochi: 'Kochi',
  trivandrum: 'Thiruvananthapuram',
  thiruvananthapuram: 'Thiruvananthapuram',
  calicut: 'Kozhikode',
  kozhikode: 'Kozhikode',
  vizag: 'Visakhapatnam',
  visakhapatnam: 'Visakhapatnam',
  baroda: 'Vadodara',
  vadodara: 'Vadodara',
  allahabad: 'Prayagraj',
  prayagraj: 'Prayagraj',
  banaras: 'Varanasi',
  varanasi: 'Varanasi',
  bhubaneshwar: 'Bhubaneswar',
  bhubaneswar: 'Bhubaneswar',
  pondicherry: 'Puducherry',
  puducherry: 'Puducherry',
  aurangabad: 'Chhatrapati Sambhajinagar',
  'chhatrapati sambhajinagar': 'Chhatrapati Sambhajinagar',
  hubli: 'Hubballi',
  'hubli-dharwad': 'Hubballi',
  hubballi: 'Hubballi',
  belgaum: 'Belagavi',
  belagavi: 'Belagavi',
  trichy: 'Tiruchirappalli',
  tiruchirappalli: 'Tiruchirappalli',
  faizabad: 'Ayodhya',
  hoshangabad: 'Narmadapuram',
  sonepat: 'Sonipat',
  bhatinda: 'Bathinda',
  ferozepur: 'Firozpur',
  jullundur: 'Jalandhar',
  ludhiana: 'Ludhiana',
  panjim: 'Panaji',
  'bokaro steel city': 'Bokaro Steel City',
  bokaro: 'Bokaro Steel City',
  'sri ganganagar': 'Sri Ganganagar',
  sriganganagar: 'Sri Ganganagar',
  ganganagar: 'Sri Ganganagar',
  yamuna: 'Yamunanagar',
  'yamuna nagar': 'Yamunanagar',
  yamunanagar: 'Yamunanagar',
};

const STATE_NORMALIZATION = {
  'delhi': 'Delhi',
  'nct of delhi': 'Delhi',
  'national capital territory of delhi': 'Delhi',
  'jammu and kashmir': 'Jammu & Kashmir',
  'jammu & kashmir': 'Jammu & Kashmir',
  'orissa': 'Odisha',
  'odisha': 'Odisha',
  'pondicherry': 'Puducherry',
  'puducherry': 'Puducherry',
  'uttaranchal': 'Uttarakhand',
  'uttarakhand': 'Uttarakhand',
  'chhatisgarh': 'Chhattisgarh',
  'chhattisgarh': 'Chhattisgarh',
  'dadra and nagar haveli and daman and diu': 'Dadra & Nagar Haveli and Daman & Diu',
  'daman and diu': 'Dadra & Nagar Haveli and Daman & Diu',
};

function normalizeCity(raw) {
  if (!raw) return 'Unknown';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const key = cleaned.toLowerCase();
  return CITY_NORMALIZATION[key] || cleaned;
}

function normalizeState(raw) {
  if (!raw) return 'Unknown';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const key = cleaned.toLowerCase();
  return STATE_NORMALIZATION[key] || cleaned;
}

function classifyTier(city) {
  const key = (city || '').toLowerCase();
  if (METRO_SET.has(key)) return 'metro';
  if (TIER2_SET.has(key)) return 'tier-2';
  return 'tier-3';
}

function extractCityState(place) {
  const comps = place.addressComponents || [];
  let city = null;
  let district = null;
  let state = null;
  let country = null;

  for (const c of comps) {
    const types = c.types || [];
    const name = c.longText || c.shortText || '';
    if (types.includes('locality')) city = name;
    else if (!city && types.includes('sublocality_level_1') && /delhi|mumbai|kolkata|chennai|bengaluru|hyderabad/i.test(name)) {
      city = name;
    }
    if (types.includes('administrative_area_level_3')) district = name;
    if (!district && types.includes('administrative_area_level_2')) district = name;
    if (types.includes('administrative_area_level_1')) state = name;
    if (types.includes('country')) country = c.shortText || name;
  }

  // Fallback from formattedAddress if needed
  const addr = place.formattedAddress || '';
  if (!city && district) city = district;
  if (!city && addr) {
    const parts = addr.split(',').map((p) => p.trim());
    if (parts.length >= 3) {
      city = parts[parts.length - 3].replace(/\d{6}/g, '').trim();
    }
  }
  if (!state && addr) {
    const parts = addr.split(',').map((p) => p.trim());
    if (parts.length >= 2) {
      state = parts[parts.length - 2].replace(/\d{6}/g, '').trim();
    }
  }

  // Handle Delhi sub-cities cleanly
  const normState = normalizeState(state);
  let normCity = normalizeCity(city);
  if (normState === 'Delhi' && (!normCity || normCity === 'Unknown' || /delhi/i.test(normCity))) {
    normCity = 'Delhi';
  }

  return { city: normCity, state: normState, country: country || 'IN' };
}

function isRetailCantabilOutlet(place) {
  const name = (place.displayName?.text || '').trim();
  const lower = name.toLowerCase();
  if (!lower.includes('cantabil')) return { keep: false, reason: 'name_no_brand' };

  if (place.businessStatus === 'CLOSED_PERMANENTLY') {
    return { keep: false, reason: 'permanently_closed' };
  }

  // Check India coordinates
  const lat = place.location?.latitude;
  const lng = place.location?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || lat < 6 || lat > 38 || lng < 68 || lng > 98) {
    return { keep: false, reason: 'outside_india' };
  }

  // Drop corporate offices, warehouses, factories, distribution centers
  if (/\b(corporate\s*office|head\s*office|regional\s*office|warehouse|godown|factory|manufacturing|plant|production\s*unit|distribution\s*cent|logistics|headoffice)\b/i.test(name)) {
    return { keep: false, reason: 'non_retail_corporate' };
  }

  // Drop Cantabil Retail India Ltd HQ listings if primaryType is corporate_office
  const types = place.types || [];
  if (place.primaryType === 'corporate_office' && !/\b(store|showroom|outlet|shop|mall)\b/i.test(name)) {
    return { keep: false, reason: 'corporate_office_type' };
  }
  if (types.includes('storage') && !types.includes('clothing_store') && !types.includes('store')) {
    return { keep: false, reason: 'warehouse_type' };
  }

  return { keep: true };
}

async function searchPlaces(query) {
  const found = [];
  let pageToken = null;
  let page = 0;

  while (page < 3) {
    const body = {
      textQuery: query,
      languageCode: 'en',
      regionCode: 'IN',
      pageSize: 20,
    };
    if (pageToken) body.pageToken = pageToken;

    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': API_KEY,
            'X-Goog-FieldMask': FIELD_MASK,
          },
          body: JSON.stringify(body),
        });
        if (res.ok) break;
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        break;
      } catch (e) {
        if (attempt === 2) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    if (!res || !res.ok) {
      const txt = res ? await res.text() : 'no response';
      console.warn(`Query failed "${query}" p${page + 1}: ${res?.status} ${txt.slice(0, 120)}`);
      break;
    }

    const data = await res.json();
    const places = data.places || [];
    found.push(...places);
    pageToken = data.nextPageToken || null;
    page++;
    if (!pageToken || places.length < 20) break;
    await new Promise((r) => setTimeout(r, 350));
  }

  return found;
}

async function runPool(items, concurrency, fn) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

async function main() {
  console.log(`Discovering Cantabil outlets across ${QUERIES.length} India queries...`);
  const t0 = Date.now();

  const byPlaceId = new Map();
  const droppedStats = {};

  await runPool(QUERIES, 8, async (q, i) => {
    const places = await searchPlaces(q);
    let added = 0;
    for (const p of places) {
      if (!p.id || byPlaceId.has(p.id)) continue;
      const check = isRetailCantabilOutlet(p);
      if (!check.keep) {
        droppedStats[check.reason] = (droppedStats[check.reason] || 0) + 1;
        continue;
      }
      const { city, state, country } = extractCityState(p);
      if (country && country !== 'IN' && country !== 'India') {
        droppedStats.non_india_country = (droppedStats.non_india_country || 0) + 1;
        continue;
      }
      byPlaceId.set(p.id, {
        place_id: p.id,
        name: (p.displayName?.text || '').trim(),
        address: (p.formattedAddress || '').trim(),
        city,
        state,
        city_tier: classifyTier(city),
        lat: Number(p.location.latitude.toFixed(6)),
        lng: Number(p.location.longitude.toFixed(6)),
        rating: typeof p.rating === 'number' ? p.rating : null,
        total_review_count: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
        business_status: p.businessStatus || 'OPERATIONAL',
        maps_url: p.googleMapsUri || `https://www.google.com/maps/place/?q=place_id:${p.id}`,
      });
      added++;
    }
    if ((i + 1) % 20 === 0 || i === QUERIES.length - 1) {
      console.log(`  [${i + 1}/${QUERIES.length}] unique stores so far: ${byPlaceId.size} (+${added} on "${q}")`);
    }
  });

  const stores = [...byPlaceId.values()].sort(
    (a, b) => (b.total_review_count || 0) - (a.total_review_count || 0)
  );

  const states = new Set(stores.map((s) => s.state));
  const cities = new Set(stores.map((s) => s.city));
  const tierCounts = { metro: 0, 'tier-2': 0, 'tier-3': 0 };
  for (const s of stores) tierCounts[s.city_tier]++;

  const summary = {
    discovered_at: new Date().toISOString(),
    queries_run: QUERIES.length,
    total_stores: stores.length,
    unique_cities: cities.size,
    unique_states: states.size,
    tier_counts: tierCounts,
    dropped: droppedStats,
    stores,
  };

  fs.writeFileSync(path.join(RAW_DIR, 'stores-discovered.json'), JSON.stringify(summary, null, 2));

  console.log(`\nDiscovery complete in ${Math.round((Date.now() - t0) / 1000)}s:`);
  console.log(`  Total unique active Cantabil stores: ${stores.length}`);
  console.log(`  Cities: ${cities.size} | States/UTs: ${states.size}`);
  console.log(`  Tiers:`, tierCounts);
  console.log(`  Stores with >= 30 total ratings: ${stores.filter((s) => s.total_review_count >= 30).length}`);
  console.log(`  Stores with >= 1 total rating:   ${stores.filter((s) => s.total_review_count >= 1).length}`);
  console.log(`  Dropped counts:`, droppedStats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
