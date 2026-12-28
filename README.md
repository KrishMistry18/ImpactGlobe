<div align="center">

# 🌍 ImpactGlobe

**Real-time Geopolitical & Financial Intelligence on a 3D Globe**

[![Live Demo](https://img.shields.io/badge/🔗_Live_Demo-impact--globe.vercel.app-0070f3?style=for-the-badge)](https://impact-globe.vercel.app)
[![Next.js](https://img.shields.io/badge/Next.js-black?style=for-the-badge&logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

*Monitor world events, geopolitical tensions, and forex impacts — all visualized on a live interactive globe.*

</div>

---

## ✨ What It Does

ImpactGlobe is an intelligence dashboard that pulls together global news, environmental data, and financial signals into a single real-time interface:

- **3D Globe + 2D Map** — animated ripple markers on a Three.js globe, switchable to a Leaflet 2D map (with automatic 2D fallback when WebGL is unavailable)
- **AI News Intelligence** — `/api/news/gemini` generates up to 20 structured geopolitical/market events with forex impact notes (using Groq as primary provider when `GROQ_API_KEY` is set, falling back to Google Gemini 2.0 Flash-Lite / 2.0 Flash, and static seed events if AI providers fail); a separate RSS polling endpoint (`/api/rss/poll`) parses 23 default public RSS feeds and analyzes headlines with Gemini
- **Live Forex Panel** — top movers sorted by 24h % change across 5 major pairs (`EUR/USD`, `GBP/USD`, `USD/JPY`, `AUD/USD`, `USD/CAD`) with custom SVG sparklines (Twelve Data API, Firestore-cached, rotating 1-pair-per-call refresh endpoint)
- **7 Environmental Overlays** — Wind speed (Open-Meteo), Temperature (Open-Meteo 2m air temp), AQI (Open-Meteo Air Quality / CAMS), Sea Surface Temp (Open-Meteo Marine), Earthquakes (USGS M2.5+ feed), Wildfires (NASA EONET v3), Storms (NASA EONET v3)
- **Real-time Push** — Firebase Firestore `onSnapshot` listeners sync new events to connected clients
- **Event Replay** — 24-hour chronological playback controls for news events and earthquake markers
- **Event Modals** — click any marker for full details, AI-generated forex impact notes, and sentiment
- **Filters** — UI controls for category, impact tier, and free-text search (plus `timeRange` support for `1h`/`6h`/`24h`/`48h` via URL query params)
- **Live News Ticker** — scrolling headlines at the bottom

---

## 🛠️ Tech Stack Used

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| 3D Globe | Three.js |
| 2D Map | Leaflet |
| Styling | Tailwind CSS v4 |
| State | Zustand |
| Data Fetching | SWR |
| Database | Firebase Firestore |
| AI | Google Gemini (2.0 Flash-Lite / 2.0 Flash / 1.5 Flash) + optional Groq |
| Forex | Twelve Data API |
| Charts | Custom SVG sparklines |
| Deployment | Vercel |

---

## 🚀 Getting Started

### Prerequisites

- Node.js 18+
- [Firebase](https://firebase.google.com) project (Firestore enabled)
- [Google Gemini API key](https://aistudio.google.com/app/apikey) (free)
- [Twelve Data API key](https://twelvedata.com) (free tier)

### 1. Clone & Install

```bash
git clone https://github.com/KrishMistry18/ImpactGlobe.git
cd ImpactGlobe
npm install
```

### 2. Environment Variables

```bash
cp .env.example .env.local
```

Fill in your keys from `.env.example` (Firebase config + API keys).

### 3. Run Dev Server

```bash
npm run dev
# Open http://localhost:3000
```

### 4. Seed Initial Data

On first load the app auto-calls `/api/news/gemini` to generate 20 events. Trigger manually anytime:

```
http://localhost:3000/api/news/gemini?force=1
```

---

## 📁 Project Structure

```
src/
├── app/
│   ├── api/
│   │   ├── env/        # Environmental endpoints (weather, AQI, earthquakes...)
│   │   ├── events/     # Globe event CRUD
│   │   ├── forex/      # Forex data + sparklines
│   │   ├── news/       # Gemini AI news generation
│   │   ├── rss/        # RSS feed polling
│   │   └── cron/       # Scheduled cleanup + heartbeat
│   └── page.tsx        # Main app page
├── components/
│   ├── globe/          # Three.js globe renderer + heatmap utils
│   ├── map/            # Leaflet 2D map
│   ├── layout/         # AppShell, TopBar
│   └── ui/             # All panels and overlays
├── hooks/              # useEnvLayer, custom hooks
├── lib/
│   ├── env/            # Environmental data fetchers
│   ├── forex/          # Twelve Data integration
│   ├── gemini/         # Gemini AI client
│   ├── realtime/       # Firebase realtime hook
│   └── firebase/       # Firebase client (browser + server + admin)
└── store/              # Zustand global store + types
```

---

## ⚙️ Scheduled Jobs & Refresh Cadence

**Production (`vercel.json`):** Currently configures **1** Vercel Cron job:

| Path | Schedule |
|---|---|
| `/api/cron/heartbeat` | Daily at `0 0 * * *` (00:00 UTC) |

> Note: `/api/cron/heartbeat` currently checks `x-admin-secret` in production, so automated Vercel Cron invocation requires aligning auth headers or configuring per-route cron entries.

**Local Development Simulator (`/api/cron/heartbeat`):** In `NODE_ENV=development`, the client pings `/api/cron/heartbeat` every minute and triggers due routes on the following schedule:

| Job | Dev Interval | Notes |
|---|---|---|
| Forex refresh (`/api/forex/refresh`) | Every 1 min | Rotates 1 of 5 pairs per call (4-min per-pair cache guard) |
| AI news (`/api/news/gemini`) | Pinged every 1 min | In-memory 4-hr success guard / 2-min retry gap |
| Earthquake data (`/api/env/earthquakes`) | Every 5 min | 5-min Firestore cache |
| Wildfire data (`/api/env/wildfires`) | Every 15 min | 15-min Firestore cache |
| AQI data (`/api/env/aqi`) | Every 30 min | 6-hr Firestore cache, background refresh |
| Data cleanup (`/api/cron/cleanup`) | Every 30 min | 6-hr run guard (72-hr retention window) |
| Wind/Temperature (`/api/env/weather`) | Every 1 hr | 6-hr Firestore cache, background refresh |
| Sea temperature (`/api/env/sea-temp`) | Every 6 hr | 48-hr Firestore cache, background refresh |

`/api/rss/poll` is **not** scheduled in `vercel.json` or `heartbeat`; it is triggered manually or via `/api/rss/trigger`.

---

## 📄 License

MIT © [Krish Mistry](https://github.com/KrishMistry18)
