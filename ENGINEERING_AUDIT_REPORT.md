# ImpactGlobe — Engineering Integrity & Production Readiness Audit Report

**Repository:** `KrishMistry18/ImpactGlobe`  
**Live URL:** `https://impact-globe.vercel.app`  
**Audit Date:** December 30, 2026  
**Infrastructure Constraint:** Zero-cost / free-tier (Vercel Hobby, Firebase Spark, Twelve Data free tier, Open-Meteo free tier, USGS, NASA EONET)

---

## 1. Executive Summary

This audit identified and remediated critical **data integrity**, **forex freshness**, **API security**, and **serverless scheduling** defects in ImpactGlobe. Prior to remediation, the live production deployment exhibited:

1. **Synthetic seed headlines presented under a `LIVE` indicator** with artificially generated recent timestamps (`2026-12-30T11:31:25Z`, `07:51:00Z`, `07:45:23Z` on `/api/events`, all `createdBy: "seed-fallback"` with `sourceUrl: null`).
2. **Critically stale forex prices** (`lastUpdated: 2026-06-14T07:14–07:18Z`, ~6.5 months old across all 5 pairs) presented with no staleness badge or warning.
3. **Critical unauthenticated backend endpoints**, including `/api/rss/trigger` forwarding `ADMIN_SECRET` internally, `/api/news/refresh` allowing unauthenticated writes, `/api/news/gemini` allowing unauthenticated LLM calls / seed overwrites, and `/api/forex/sparkline/[pair]` allowing unauthenticated pass-through calls to Twelve Data.
4. **Open-Meteo background refreshes permanently stuck** (`stale: true, refreshing: true` on live `/api/env/weather`, `/api/env/aqi`, `/api/env/sea-temp`) because 10-batch passes with 12s delays (~120s) exceeded Vercel Hobby's 60s `maxDuration` limit.
5. **Broken daily cron auth & self-HTTP calls** in `/api/cron/heartbeat` (`x-admin-secret` mismatch with Vercel Cron `Authorization: Bearer <CRON_SECRET>`, and `NEXT_PUBLIC_APP_URL || 'http://localhost:3000'`).

---

## 2. Confirmed Issues, Root Causes & Remediations

### P0 — Real-Time News Integrity

| ID | Issue & Evidence | Root Cause | Remediation |
|---|---|---|---|
| N-1 | Live `/api/events` returned 20 `seed-fallback` events with `sourceUrl: null` and recent timestamps | `src/app/api/news/gemini/route.ts` prompted Groq/Gemini without RSS sources, fell back to `SEED_EVENTS`, and stamped artificial `hoursAgo` timestamps via `publishedAtIso()`. | Replaced ungrounded LLM generation with unified source-grounded RSS ingestion (`src/lib/news/ingest.ts`). Static seed rows are purged on real ingestion and never inserted into Firestore. |
| N-2 | `LIVE` badge displayed over synthetic/empty feeds | `Header.tsx` and `NewsTicker.tsx` hardcoded pulsing `LIVE` labels regardless of event provenance. | Replaced with truthful states: `Source Feed`, `No Live Feed`, or `Demo`. |
| N-3 | Demo/sample events mixed with live code paths | No isolated Demo Mode state. | Added explicit `demoMode` toggle in header and empty state; `SEED_EVENTS` rewritten as clearly labeled `Sample:` scenarios with zero fabricated timestamps or percentages. |
| N-4 | RSS pipeline dropped original timestamps & URLs | `src/app/api/rss/poll/route.ts` set `published_at: now.toISOString()` and omitted `source_url`, `publisher`, `ingested_at`. `src/lib/rss/parser.ts` fabricated `new Date()` when `pubDate` was missing. `src/lib/news/newsdata.ts` explicitly stamped `now.toISOString()`. | Preserved real publication dates strictly (`parseRealPublicationDate()`), dropped undated/future items, stored `publisher`, `source_url`, `published_at`, `ingested_at`, `provenance`, `coord_precision`. |
| N-5 | Fabricated forex percentages (`-0.8%`, `+30%`, etc.) | Prompts and `newsdata.ts` heuristics forced numeric `movePercent` values without market data. | Removed `movePercent` from AI prompts, seed data, `newsdata.ts`, and UI; `sanitizeQualitativeForexImpacts()` strips any percentage moves. UI labels commentary as **Qualitative FX Implications (Unverified Analysis)**. |
| N-6 | Weak deduplication & non-idempotent writes | Only compared first 50 chars of headline; random Firestore doc IDs. | Implemented canonical URL normalization, GUID check, Jaccard headline similarity (`>=0.72`), and deterministic SHA-256 doc IDs (`rss_<hash>`). |
| N-7 | Inverted expiration filter in `GET /api/events` | `row.expires_at <= now + 48h` kept expired rows instead of active rows. | Fixed to `row.expires_at >= nowIso` and excluded `seed-fallback`/`demo` rows unless `?include_demo=1`. |

### P0 — Forex Data Freshness

| ID | Issue & Evidence | Root Cause | Remediation |
|---|---|---|---|
| F-1 | All 5 pairs stale since `2026-06-14` (~6.5 months) on live `/api/forex/pairs` | `/api/forex/pairs` was read-only; `/api/cron/heartbeat` failed auth on Vercel Cron; no route triggered Twelve Data refresh. | Added shared `src/lib/forex/refresh.ts` with Twelve Data schema validation, atomic Firestore lease (`forex_refresh_lock`), 5-min cooldown, and 1-pair-per-run `after()` stale refresh in `/api/forex/pairs`. Wired `refreshStaleForexPairs()` directly into daily `/api/cron/heartbeat`. |
| F-2 | Stale prices shown with no warning | UI lacked freshness classification, provider timestamp, or error states. | Added `classifyDataFreshness()` returning `live` (<=15m), `delayed` (<=2h), `stale` (<=24h), `expired` (>24h), `rate_limited`, and `unavailable`. Updated `ForexPanel.tsx` with explicit badges, UTC cache timestamp, age, and warning banners. |
| F-3 | `extractSparklineData()` mutated input array & kept `NaN` | Called `.reverse()` directly and didn't filter non-finite numbers. | Switched to non-mutating `[...values].reverse()` with finite positive filtering. |

### P1 — Backend Security

| ID | Issue | Severity | Remediation |
|---|---|---|---|
| S-1 | `src/app/api/rss/trigger/route.ts` forwarded `ADMIN_SECRET` from an unauthenticated route | **Critical** | Locked behind `isCronOrAdminAuthorized()` (fail-closed) and invokes `runGroundedRssIngest()` directly. |
| S-2 | `src/app/api/news/refresh/route.ts` had zero authentication | **Critical** | Locked behind `isCronOrAdminAuthorized()` (fail-closed). |
| S-3 | `src/app/api/news/gemini/route.ts` allowed unauthenticated LLM/seed writes | **High** | Removed LLM/seed generation; now runs leased, cooldown-gated source-grounded RSS ingest; `?force=1` requires auth; durable IP rate limit for non-admin callers. |
| S-4 | Naive string secret checks & missing fail-closed behavior | **High** | Created `src/lib/security/auth.ts` with `crypto.timingSafeEqual` (`safeEqual`), requiring length >=8 and returning `false` when unset. |
| S-5 | `/api/forex/sparkline/[pair]` exposed unauthenticated Twelve Data calls | **High** | Converted to cache-only Firestore reader with durable IP rate limiting and strict pair allowlist (`MAJOR_PAIRS`). |
| S-6 | No SSRF protection on RSS fetching | **Medium** | `isSafePublicUrl()` blocks loopback, RFC1918, link-local/metadata (`169.254.169.254`), IPv6 private, credentials-in-URL, and non-http(s) schemes, including post-redirect targets; 8s timeout & 5 MB cap. |
| S-7 | In-memory rate limits & single-flight flags broken on serverless | **Medium** | Created `src/lib/security/locks.ts` using atomic Firestore transactions for distributed leases (`system_locks`) and durable rate limits (`rate_limits`). |
| S-8 | Missing input validation & inconsistent `confidenceScore` in `/api/events` & `/api/events/[id]` | **Medium** | Added strict validation (bounds, enums, URL protocols, string lengths), 404 check before `update()`/`delete()`, normalized confidence (0–100), and stripped raw internal error strings. |
| S-9 | No `firestore.rules` in repository | **Medium** | Authored locked-down `firestore.rules` (public read on display docs only; deny all client writes and operational collections). Requires manual deployment in Firebase Console. |
| S-10 | `next.config.ts` had `typescript: { ignoreBuildErrors: true }` | **Low** | Removed flag so production builds enforce strict TypeScript checks. |

### P1 — Scheduling & Data Resilience

- Reconciled `vercel.json` (`0 0 * * *`, Vercel Hobby compliant) with `/api/cron/heartbeat` auth (`Authorization: Bearer <CRON_SECRET>`).
- Replaced self-referential HTTP `fetch()` fan-out with direct `Promise.allSettled()` execution of `runGroundedRssIngest()`, `refreshStaleForexPairs()`, USGS earthquakes, NASA EONET wildfires, and storms.
- Reduced Open-Meteo sampling grid from `8°` (~1,080 pts / ~120s — exceeded `maxDuration = 60`) to `15°` (~312 pts / 4 batches / ~24s) with Firestore leases so background refreshes complete reliably within Hobby limits.
- Updated `src/lib/env/usgs.ts` and `src/lib/env/eonet.ts` to throw on upstream/malformed responses instead of silently returning `[]` and overwriting valid cached data.

### P2 — UI & Automated Verification

- Added collapsible mobile drawer toggle in `RightRail.tsx` so narrow viewports keep the globe/map unobstructed.
- Guarded `TooltipOverlay.tsx`, `NewsTicker.tsx`, `EventModal.tsx`, `NewsInsightPanel.tsx`, and `EnvDataPanel.tsx` against missing/invalid timestamps (no `RangeError`).
- Added zero-dependency Node test suite `tests/integrity.test.mjs` (`npm test`): **13/13 passing** covering auth fail-closed behavior, SSRF guards, URL canonicalization, grounded source validation, stripping fabricated percentages, deduplication, freshness classification (explicitly verifying 6.5-month-old forex = `expired`), and malformed API response handling.

---

## 3. Environment & Live Verification Notes

Local `.env.local` key presence audit (values never inspected or printed):
- Present: `NEXT_PUBLIC_FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `GEMINI_API_KEY`, `TWELVE_DATA_API_KEY`, `ADMIN_SECRET`, `CRON_SECRET`
- Missing: `GROQ_API_KEY`, `NEWSDATA_API_KEY`, `NEXT_PUBLIC_APP_URL`

Pre-remediation live API observations (`2026-12-30T12:54Z`):
- `/api/events`: 20 `seed-fallback` items, `sourceUrl: null`, fake timestamps on `2026-12-30`.
- `/api/forex/pairs`: 5 pairs, all `lastUpdated: 2026-06-14T07:14–07:18Z`.
- `/api/env/earthquakes`: live (32 events).
- `/api/env/wildfires`: live (50 events).
- `/api/env/storms`: live (1 event).
- `/api/env/weather`, `/api/env/aqi`, `/api/env/sea-temp`: cached points present (`1035`, `1035`, `618`) but stuck `stale=True, refreshing=True`.

Post-remediation verification results are recorded in the final deployment response after clean install, tests, typecheck, lint, build, push, and live checks complete.

---

## 5. Final Production-Readiness Remediation Addendum (Dec 30, 2026)

Following independent review of commit `ceda4b0`, the following final hardening was completed, tested, and deployed:

1. **Centralized Administrator Authorization for Event Mutations (`src/lib/security/eventAuth.ts`, `src/lib/security/eventValidation.ts`)**:
   - `POST /api/events` and `PATCH`/`DELETE /api/events/[id]` now enforce verified admin authorization (`x-admin-secret`, Firebase custom claim `admin: true` / `role: "admin"`, or `email_verified: true` in `ADMIN_EMAILS`).
   - Returns `401` on missing/invalid credentials and `403` on authenticated non-admin Firebase accounts.
   - Records actor identity (`actor_uid`, `actor_email`, `actor_role`, `audit_at`) and writes immutable entries to `event_audit_log`.
   - `PATCH` never modifies `published_at`, `ingested_at`, `source_url`, `publisher`, `provenance`, or `created_by`.
   - Strict nested validation on `forexImpacts[]` rejects `movePercent`, invalid pair formats, invalid directions/magnitudes, and oversized strings.
   - Manual submissions (`provenance: "manual"`, `verification_status: "unverified-manual"`) are separated from the default `GET /api/events` source-backed feed (`?include_manual=1` opts in).
2. **Firestore Security Rules Deployed & Live-Verified (`firestore.rules`, `firebase.json`)**:
   - Added deny-all rule for `event_audit_log`.
   - Deployed via `firebase deploy --only firestore:rules --project impactglobe` (`DEPLOY_EXIT=0`).
   - Verified unauthenticated Firestore REST access (`11/11` passed):
     - `200`: `GET events`, `GET forex_cache`, `GET env_data_cache/earthquakes`
     - `403`: `GET system_locks/probe`, `GET rate_limits/probe`, `GET event_audit_log/probe`, `GET env_data_cache/rss_ingest_status`
     - `403`: `PATCH events/unauthorized_probe`, `PATCH forex_cache/unauthorized_probe`, `PATCH env_data_cache/unauthorized_probe`, `PATCH event_audit_log/unauthorized_probe`
3. **Forex Observation vs. Retrieval Timestamp Separation**:
   - `GET /api/forex/pairs` now derives freshness from `providerTimestamp` (when Twelve Data observed the quote), NOT `lastUpdated` (when the server fetched it).
   - Verified live queue progression: `USD/CAD` (`13:15Z`), `EUR/USD` (`13:22Z`), and `GBP/USD` (`13:30Z`) auto-refreshed from Twelve Data (`providerTimestamp: 2026-12-29T20:00:00.000Z`, honestly marked `stale`, **never `live`**).
   - Confirmed 5-min free-tier cooldown skipped redundant refreshes cleanly.
   - `ForexPanel.tsx` displays both `Observed:` and `Fetched:` timestamps.
4. **Accurate Source-Linked Terminology**:
   - Replaced `"verified"` UI labels with `"source-linked"` / `"Source-Linked RSS (Not Fact-Checked)"`, `"Source-Linked + AI Summary (Unverified)"`, and `"Manual Submission (Unverified)"`.
   - Heuristic `confidenceScore` is never presented as a calibrated probability.
5. **Automated Test Suite (`tests/integrity.test.mjs`, `tests/event-auth.test.mjs`)**:
   - **25/25 tests passing** (0 failures), `npm run typecheck` exit `0`, `npm run lint` exit `0` (0 warnings), `npm run build` exit `0` (strict TS).

## 6. Remaining Limitations & Required Manual Actions

1. **Configure `ADMIN_EMAILS` / Firebase Custom Claims (Optional for UI admins):** Set `ADMIN_EMAILS` in Vercel Production env vars (comma-separated verified emails) or assign `{ admin: true }` custom claims to Firebase users who need `POST`/`PATCH`/`DELETE` access on `/api/events`.
2. **Verify Vercel Production Env Vars:** Ensure `CRON_SECRET`, `ADMIN_SECRET`, `GEMINI_API_KEY`, and `TWELVE_DATA_API_KEY` remain valid in Vercel Production settings.
3. **Hobby Tier Cron Frequency:** Vercel Cron runs once daily (`0 0 * * *`). Higher-frequency guaranteed scheduling is not available on Vercel Hobby.
4. **Twelve Data Free-Tier Observations:** Quotes reflect delayed/EOD provider timestamps rather than live tick data; freshness badges reflect observation time honestly.
5. **Approximate RSS Geocoding:** RSS articles use country-level coordinates (`coordPrecision: "country"`). Exact hazard coordinates come from USGS/NASA EONET layers.
6. **Unused Dependencies:** `recharts`, `react-leaflet`, `@anthropic-ai/sdk`, and `web-push` remain in `package.json` pending optional cleanup.

