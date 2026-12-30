<div align="center">

# 🌍 ImpactGlobe

**Source-Grounded Geopolitical, Environmental & FX Monitoring Dashboard**

[![Live Demo](https://img.shields.io/badge/🔗_Live_Demo-impact--globe.vercel.app-0070f3?style=for-the-badge)](https://impact-globe.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js_16-black?style=for-the-badge&logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript_5-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

*Track source-linked world news, qualitative FX implications, cached forex quotes, and live environmental layers on an interactive 3D globe with automatic 2D Leaflet fallback.*

</div>

---

## ✨ What It Does

- **3D Globe + Automatic 2D Map Fallback** — interactive Three.js globe with day/night city-lights shader, animated ripple markers, heatmaps, and wind streamlines; automatically falls back to Leaflet 2D map when WebGL is unavailable or context is lost
- **Source-Grounded News Ingestion** — parses 23 default public RSS feeds with SSRF filtering, preserves original publisher names, URLs, and publication timestamps, deduplicates by canonical URL / GUID / headline Jaccard similarity, and uses idempotent SHA-256 Firestore document IDs
- **Grounded AI Enrichment (Optional)** — when `GEMINI_API_KEY` is configured, Google Gemini analyzes only indexed RSS headlines and outputs factual summaries plus **qualitative, unverified** FX direction notes (no fabricated percentages). Falls back deterministically to raw RSS items if AI is unavailable
- **Isolated Demo Mode** — illustrative static scenarios live behind an explicit **Demo** toggle in the header and are never written into the live Firestore `events` collection or labeled as `LIVE`
- **FX Markets Panel with Observation-Based Freshness** — 5 major pairs (`EUR/USD`, `GBP/USD`, `USD/JPY`, `AUD/USD`, `USD/CAD`) from Twelve Data with custom SVG sparklines, separating **quote observation time** (`providerTimestamp`) from **cache retrieval time** (`lastUpdated`). Freshness badges (`LIVE`, `DELAYED`, `STALE CACHE`, `EXPIRED CACHE`, `RATE LIMITED`, `UNAVAILABLE`) reflect quote observation age so recently fetched end-of-day quotes are never labeled `LIVE`
- **7 Environmental Overlays** — Wind speed, 2m Air Temperature, Air Quality (CAMS), Sea Surface Temperature (Open-Meteo), Earthquakes (USGS M2.5+ GeoJSON), Wildfires & Severe Storms (NASA EONET v3)
- **24-Hour Event Replay** — chronological playback scrubber for live news events and earthquakes
- **Real-Time Synchronization** — Firebase Firestore `onSnapshot` listeners push updates to clients while excluding any legacy demo/seed entries
- **Search, Filters & Mobile Drawer** — category, impact level, free-text search (including publisher), URL-synced time range (`1h`/`6h`/`24h`/`48h`), and collapsible right-hand rail on mobile viewports

---

## 🏗️ Architecture & Data Flow

```mermaid
flowchart LR
    RSS["23 Public RSS Feeds"] -->|SSRF-safe fetch & dedupe| Ingest["/lib/news/ingest.ts"]
    Ingest -->|Optional indexed headlines| Gemini["Google Gemini API"]
    Ingest -->|Idempotent upsert + provenance| FS[("Firebase Firestore")]
    TD["Twelve Data Free Tier"] -->|Leased, paced refresh| FXLib["/lib/forex/refresh.ts"]
    FXLib --> FS
    OM["Open-Meteo (Weather/AQ/Marine)"] -->|15 deg grid, 60s budget| FS
    USGS["USGS M2.5+ & NASA EONET v3"] --> FS
    Cron["Vercel Hobby Cron (0 0 * * *)"] -->|Bearer CRON_SECRET| HB["/api/cron/heartbeat"]
    HB --> Ingest
    HB --> FXLib
    FS -->|onSnapshot / API routes| UI["Next.js 16 Client"]
    UI -->|WebGL OK| Globe["Three.js 3D Globe"]
    UI -->|WebGL unavailable| Map2D["Leaflet 2D Map"]
```

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript 5 (`strict: true`, build checks enabled) |
| 3D Globe | Three.js 0.184 |
| 2D Map | Leaflet 1.9 |
| Styling | Tailwind CSS v4 |
| State & Fetching | Zustand, SWR |
| Database & Auth | Firebase Firestore & Admin SDK |
| AI (optional) | Google Gemini (`gemini-2.0-flash-lite` / `2.0-flash` / `1.5-flash`) |
| Market Data | Twelve Data API (free tier) |
| Environmental | Open-Meteo (Forecast, Air Quality, Marine), USGS, NASA EONET v3 |
| Charts | Custom inline SVG sparklines |
| Tests | Node.js built-in test runner (`node --test`) |
| Hosting | Vercel (Hobby free tier) |

---

## 🌐 Genuine Data Sources & Refresh Intervals

| Feed / Layer | Source | Production Refresh Mechanism | Cache TTL |
|---|---|---|---|
| Geopolitical & macro news | 23 public RSS feeds (`src/lib/rss/sources.ts`) | Daily Vercel Cron + leased on-demand ingest (`>=30m` gap) | 72h event retention |
| FX quotes & 24h sparklines | Twelve Data API (`EUR/USD`, `GBP/USD`, `USD/JPY`, `AUD/USD`, `USD/CAD`) | Daily Vercel Cron + leased single-pair background refresh when `>=60m` stale (`5m` cooldown) | 60m target (`EXPIRED > 24h`) |
| Earthquakes (M2.5+) | USGS GeoJSON feed | On-demand cached route | 5 min |
| Wildfires & Severe Storms | NASA EONET v3 | On-demand cached route | 15 min |
| Wind & 2m Temperature | Open-Meteo Forecast API (15° grid) | On-demand leased `after()` refresh | 6 hr |
| Air Quality (PM2.5 / EAQI) | Open-Meteo Air Quality / CAMS (15° grid) | On-demand leased `after()` refresh | 6 hr |
| Sea Surface Temperature | Open-Meteo Marine API (15° grid) | On-demand leased `after()` refresh | 48 hr |

### Vercel Hobby Scheduling Constraints

`vercel.json` configures **1** daily cron job (within Vercel Hobby's free-tier limits):

| Path | Schedule | Auth |
|---|---|---|
| `/api/cron/heartbeat` | `0 0 * * *` (daily, 00:00 UTC) | `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret` / `x-admin-secret` |

The daily cron directly invokes internal modules (`runGroundedRssIngest`, `refreshStaleForexPairs`, USGS, and EONET refreshers) via `Promise.allSettled` — it does **not** make self-referential HTTP requests or forward secrets. Automated sub-daily / 4-hour scheduling is **not** claimed on Vercel Hobby; freshness between daily cron runs relies on strictly leased, rate-limited on-demand background refreshes.

---

## 🔒 Security Design

- **Fail-Closed Auth (`src/lib/security/auth.ts`)**: All privileged routes (`/api/cron/*`, `/api/rss/poll`, `/api/rss/trigger`, `/api/news/refresh`, `/api/forex/refresh`, `/api/forex/init`, `DELETE /api/env/clear-cache`) use constant-time `crypto.timingSafeEqual` verification and deny access whenever secrets are unset or shorter than 8 characters.
- **No Secret Forwarding**: `/api/rss/trigger` now requires authentication and runs ingestion directly rather than forwarding `ADMIN_SECRET` over HTTP.
- **SSRF Protection**: RSS fetching allows only public `http:`/`https:` URLs, blocks loopback/private/link-local/cloud-metadata hosts (including redirects), enforces timeouts (8s), and caps feed body size (5 MB).
- **Serverless Concurrency & Quota Protection (`src/lib/security/locks.ts`)**: Atomic Firestore transactions provide distributed single-flight leases (`system_locks`) and durable fixed-window rate limiting (`rate_limits`). `/api/forex/sparkline/[pair]` serves cached Firestore data only.
- **Input & Provenance Validation**: Event write APIs (`POST`/`PATCH`) validate types, bounds, enums, and URL protocols. LLM outputs must reference a valid `sourceIndex`, retain the original feed URL/publisher/`pubDate`, and have fabricated percentage moves stripped.
- **Event Mutation Authorization (`src/lib/security/eventAuth.ts`)**: `POST /api/events` and `PATCH`/`DELETE /api/events/[id]` require verified administrator authorization via `x-admin-secret`, Firebase custom claim (`admin: true` / `role: "admin"`), or `email_verified: true` in `ADMIN_EMAILS`. Returns `401` on missing/invalid credentials and `403` on authenticated non-admin accounts, writes audit entries to `event_audit_log`, keeps RSS provenance/timestamps immutable on `PATCH`, and rejects fabricated `movePercent` values in nested `forexImpacts`.
- **Firestore Security Rules (`firestore.rules`)**: Deployed to Firebase project `impactglobe`. Client reads are restricted to public display collections (`events`, `forex_cache`, public `env_data_cache` docs); **all client writes and internal collections (`system_locks`, `rate_limits`, `rss_sources`, `event_dedup_log`, `event_audit_log`, `aqi_history`) are denied**.

---

## 🚀 Getting Started

### Prerequisites

- Node.js 20+ (tested on Node 24)
- Firebase project with Firestore enabled
- Optional: [Google Gemini API key](https://aistudio.google.com/app/apikey) (free tier) for grounded AI summaries
- Optional: [Twelve Data API key](https://twelvedata.com) (free tier) for forex quotes

### Install & Run

```bash
npm ci
cp .env.example .env.local
# Populate Firebase, CRON_SECRET, ADMIN_SECRET, and optional API keys
npm run dev
```

### Verification Commands

```bash
npm test          # Automated integrity, auth, SSRF, dedupe, provenance & freshness tests
npm run typecheck # Strict TypeScript check (tsc --noEmit)
npm run lint      # ESLint
npm run build     # Next.js production build (strict TypeScript enforced)
```

---

## ⚠️ Known Limitations

- **Vercel Hobby Cron Frequency**: Scheduled cron runs once daily at 00:00 UTC. Between runs, forex/env/RSS refresh only when visitors trigger cooldown-protected background jobs.
- **Coordinate Precision**: RSS articles rarely contain lat/lon coordinates; events are geocoded to approximate **country-level coordinates** (`coordPrecision: "country"`). Use USGS/NASA EONET layers for exact hazard coordinates.
- **Open-Meteo Grid Resolution**: Global heatmap passes use a 15° sampling grid (~312 points in 4 batches) so refreshes finish within Vercel Hobby's 60-second `maxDuration` cap.
- **Temperature Layer Naming**: Internal key `temperature_anomaly` stores and displays **actual 2m air temperature (°C)**, not deviation from a historical baseline.
- **Qualitative FX Notes Only**: AI-generated forex commentary is directional and unverified — no historical backtesting, observed move percentages, or predictive accuracy claims are made.
- **Source-Linked ≠ Fact-Checked**: RSS articles link to original publishers (`Source-Linked RSS (Not Fact-Checked)`) and are not independently fact-checked. AI summaries and qualitative FX interpretations are labeled unverified. Stored `confidenceScore` values are heuristic metadata flags, not calibrated probabilities.
- **Twelve Data Free-Tier Quote Timestamps**: Free-tier quotes may reflect delayed or end-of-day observations (e.g. `20:00 UTC` previous day); the panel reports both observation and fetch timestamps and honestly marks them `DELAYED` or `STALE CACHE` rather than `LIVE`.
- **Manual Submissions Isolated**: Admin-created manual entries (`POST /api/events`) are stamped `provenance: "manual"` / `verification_status: "unverified-manual"` and excluded from the default `GET /api/events` source-backed feed unless `?include_manual=1`.
- **Unused Packages**: `recharts`, `react-leaflet`, `@anthropic-ai/sdk`, and `web-push` remain in `package.json` pending optional cleanup.

---

## 📄 Responsible-Use Disclosure

ImpactGlobe is an informational and portfolio engineering project. It does **not** provide financial, trading, investment, or emergency-response advice. AI-generated summaries and qualitative FX implications may contain errors and are strictly labeled as unverified. Always verify events directly against linked primary publishers and official agencies (USGS, NASA, central banks).

---

## 📄 License

MIT © [Krish Mistry](https://github.com/KrishMistry18)
