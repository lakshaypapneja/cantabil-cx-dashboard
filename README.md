# Cantabil Store Review Audit - India

Static, single-page audit of publicly visible Google Maps listings and written reviews for Cantabil exclusive brand outlets across India. No build step, no backend, no API keys in client code — deployable directly to GitHub Pages as-is.

## Scope & Disclaimer

- Uses **only publicly visible Google Maps listings and reviews** as of the scrape date (`2026-12-22`).
- **Not a customer survey.** Voluntary Google Maps reviews are not representative of total store traffic or sales.
- **Nothing in this repository describes company practice**, internal operations, inventory levels, or footfall.

## Repository Layout

- `index.html` — Single-page static dashboard (vanilla HTML/CSS/JS, zero external dependencies). Computes all headline figures, tier comparisons, Bottom 20 vs Top 20 theme mixes, state/city tables, low-data quarantine table, and CSV exports directly from `data/stores.json`.
- `data/stores.json` — Cleaned, deduplicated dataset of 636 active Cantabil outlets across 269 cities and 20 states/UTs (against the 652 exclusive brand outlets across 308 cities and 21 states reported as of 31 Mar 2026), with derived metrics, complaint theme counts, and quoted 1–2★ reviews.
- `data/city-tiers.json` — Deterministic city-tier classification rule (Metro = 25 cities across India's 8 major urban agglomerations; Tier-2 = 95 Class-Y / major Class-I cities; Tier-3 = all other cities/towns).
- `scripts/` — Reproducible collection and build scripts (require `.env` with `GOOGLE_PLACES_API_KEY` and `APIFY_TOKENS`, gitignored):
  - `scripts/1-discover-stores.mjs` — Exhaustive India-wide outlet discovery via Google Places API (New), deduplicated on `place_id`, dropping permanently closed and corporate/warehouse listings.
  - `scripts/2-scrape-reviews.mjs` — Resumable Apify (`compass/google-maps-reviews-scraper`) collector for newest written reviews and owner-reply presence.
  - `scripts/2b-fetch-places-reviews.mjs` — Supplemental Google Places API (New) review fetcher for remaining outlets.
  - `scripts/3-build-stores-json.mjs` — Normalizes geography, enforces the `>= 30` written-review eligibility threshold, tags 1–2★ complaint themes, and writes `data/stores.json`.

## Threshold & Low-Data Quarantine

Outlets must have **30 or more written reviews** to enter any average, tier comparison, state/city aggregate, or Top/Bottom 20 ranking. Outlets with fewer than 30 written reviews are displayed in a separate Low-Data Table and excluded from all averages.

## Expanding the Apify Deep Scrape

`scripts/2-scrape-reviews.mjs` checkpoints after every chunk to `raw/apify-reviews.json`. To deepen review coverage across additional outlets from the 636 discovered stores, add a fresh public-actor Apify token to `.env` (`APIFY_FRESH_TOKEN=...`) and run:

```bash
node scripts/2-scrape-reviews.mjs
node scripts/3-build-stores-json.mjs
```

## Local Preview & GitHub Pages

```bash
python3 -m http.server 8080
# Open http://localhost:8080
```

For GitHub Pages, publish the `main` branch root (`/`).
