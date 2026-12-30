import { adminDb } from '@/lib/firebase/admin'
import { parseMultipleFeeds, filterNewItems } from '@/lib/rss/parser'
import { DEFAULT_RSS_SOURCES } from '@/lib/rss/sources'
import { analyzeWithGemini } from '@/lib/gemini/client'
import { isSafePublicUrl, canonicalizeUrl } from '@/lib/security/auth'
import { acquireLease, releaseLease } from '@/lib/security/locks'
import {
  buildEventDocId,
  classifyImpactFromText,
  deduplicateNewsItems,
  extractPublisherFromUrl,
  geocodeFromText,
  matchGroundedSource,
  parseRealPublicationDate,
  sanitizeCategory,
  type GroundedCandidateInput,
  type VerifiedGroundedEvent,
} from '@/lib/news/provenance'

const INGEST_LOCK = 'rss_ingest_lock'
const INGEST_META_DOC = 'rss_ingest_status'
const LOCK_TTL_MS = 90_000
const MIN_REFRESH_GAP_MS = 30 * 60_000 // 30 minutes minimum between automatic RSS ingests
const WINDOW_HOURS = 48
const MAX_AI_ITEMS = 18
const MAX_SAVED_EVENTS = 25

export interface IngestResult {
  success: boolean
  skipped?: boolean
  reason?: string
  mode: 'rss-ai' | 'rss-direct' | 'none'
  feedsTotal: number
  feedsSucceeded: number
  feedsFailed: number
  itemsParsed: number
  itemsDeduplicated: number
  created: number
  aiWarning?: string
  ingestedAt: string
}

/**
 * Clean up legacy synthetic `seed-fallback` rows from the live Firestore `events`
 * collection when real source-backed events have been ingested.
 */
async function purgeLegacySeedRows(): Promise<number> {
  try {
    const snap = await adminDb
      .collection('events')
      .where('created_by', 'in', ['seed-fallback', 'ai-auto'])
      .get()
    if (snap.empty) return 0
    const batch = adminDb.batch()
    let deleted = 0
    for (const doc of snap.docs) {
      const data = doc.data()
      // Only delete ungrounded rows (no valid source_url)
      if (!data.source_url) {
        batch.delete(doc.ref)
        deleted++
      }
    }
    if (deleted > 0) await batch.commit()
    return deleted
  } catch {
    return 0
  }
}

/**
 * Check the timestamp of the last successful RSS ingestion.
 */
export async function getLastIngestStatus(): Promise<{
  lastIngestedAt: string | null
  lastMode: string | null
  feedsSucceeded: number
  feedsFailed: number
  itemsCreated: number
}> {
  try {
    const doc = await adminDb.collection('env_data_cache').doc(INGEST_META_DOC).get()
    if (!doc.exists) {
      return { lastIngestedAt: null, lastMode: null, feedsSucceeded: 0, feedsFailed: 0, itemsCreated: 0 }
    }
    const d = doc.data()!
    return {
      lastIngestedAt: d.fetched_at || null,
      lastMode: d.mode || null,
      feedsSucceeded: Number(d.feeds_succeeded || 0),
      feedsFailed: Number(d.feeds_failed || 0),
      itemsCreated: Number(d.items_created || 0),
    }
  } catch {
    return { lastIngestedAt: null, lastMode: null, feedsSucceeded: 0, feedsFailed: 0, itemsCreated: 0 }
  }
}

/**
 * Build deterministic source-backed events directly from RSS items without AI.
 * Used when Gemini is unavailable, unconfigured, or rate-limited.
 */
function buildDirectRssEvents(
  items: Array<{
    title: string
    link: string
    pubDate: string
    publisher: string
    contentSnippet?: string
  }>,
  ingestedAtIso: string,
): VerifiedGroundedEvent[] {
  const events: VerifiedGroundedEvent[] = []
  for (const item of items) {
    if (events.length >= MAX_SAVED_EVENTS) break
    const publishedAt = parseRealPublicationDate(item.pubDate)
    if (!publishedAt) continue
    const geo = geocodeFromText(`${item.title} ${item.contentSnippet ?? ''}`)
    if (!geo) continue
    const impactLevel = classifyImpactFromText(item.title, item.contentSnippet)
    const category = sanitizeCategory(`${item.title} ${item.contentSnippet ?? ''}`)
    const expiresAt = new Date(Date.parse(publishedAt) + 72 * 3_600_000).toISOString()

    events.push({
      docId: buildEventDocId(item.link),
      headline: item.title.slice(0, 140),
      country: geo.name,
      lat: geo.lat,
      lon: geo.lon,
      coordPrecision: 'country',
      impactLevel,
      category,
      summary: (item.contentSnippet || item.title).slice(0, 450),
      sentiment: 'Not assessed (AI unavailable)',
      forexImpacts: [],
      sourceUrl: canonicalizeUrl(item.link),
      publisher: item.publisher || extractPublisherFromUrl(item.link),
      publishedAt,
      ingestedAt: ingestedAtIso,
      expiresAt,
      provenance: 'source-rss',
      createdBy: 'rss-direct',
    })
  }
  return events
}

/**
 * Source-grounded RSS ingestion pipeline.
 * - NEVER generates fictitious news events
 * - NEVER assigns artificial publication timestamps
 * - NEVER fabricates forex percentage movements
 * - Enforces distributed Firestore lease & idempotent URL-hashed doc IDs
 */
export async function runGroundedRssIngest(options: {
  force?: boolean
  minGapMs?: number
} = {}): Promise<IngestResult> {
  const ingestedAtIso = new Date().toISOString()
  const minGapMs = options.minGapMs ?? MIN_REFRESH_GAP_MS

  if (!options.force) {
    const status = await getLastIngestStatus()
    if (status.lastIngestedAt) {
      const ageMs = Date.now() - Date.parse(status.lastIngestedAt)
      if (Number.isFinite(ageMs) && ageMs < minGapMs) {
        return {
          success: true,
          skipped: true,
          reason: `Recent ingestion ${Math.round(ageMs / 60_000)}m ago`,
          mode: 'none',
          feedsTotal: 0,
          feedsSucceeded: 0,
          feedsFailed: 0,
          itemsParsed: 0,
          itemsDeduplicated: 0,
          created: 0,
          ingestedAt: status.lastIngestedAt,
        }
      }
    }
  }

  const lease = await acquireLease(INGEST_LOCK, LOCK_TTL_MS)
  if (!lease.acquired) {
    return {
      success: true,
      skipped: true,
      reason: 'Another ingestion is currently in progress',
      mode: 'none',
      feedsTotal: 0,
      feedsSucceeded: 0,
      feedsFailed: 0,
      itemsParsed: 0,
      itemsDeduplicated: 0,
      created: 0,
      ingestedAt: ingestedAtIso,
    }
  }

  try {
    // Load active sources from Firestore if present, otherwise defaults; filter SSRF-safe only.
    let sources = DEFAULT_RSS_SOURCES.map((s) => ({ name: s.name, url: s.url }))
    try {
      const snap = await adminDb.collection('rss_sources').where('is_active', '==', true).get()
      if (!snap.empty) {
        const dbSources = snap.docs
          .map((d) => ({ name: String(d.data().name || ''), url: String(d.data().url || '') }))
          .filter((s) => isSafePublicUrl(s.url))
        if (dbSources.length > 0) sources = dbSources
      }
    } catch {
      // Keep default public RSS sources
    }

    const { feeds, failedCount } = await parseMultipleFeeds(sources)
    const rawItems = feeds.flatMap((f) => f.items)
    const recentItems = filterNewItems(rawItems, new Date(Date.now() - WINDOW_HOURS * 3_600_000))
    const deduped = deduplicateNewsItems(
      recentItems.sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate)),
    )

    if (deduped.length === 0) {
      return {
        success: false,
        reason: feeds.length === 0 ? 'All RSS feeds failed' : 'No recent source-backed RSS items found',
        mode: 'none',
        feedsTotal: sources.length,
        feedsSucceeded: feeds.length,
        feedsFailed: failedCount,
        itemsParsed: rawItems.length,
        itemsDeduplicated: 0,
        created: 0,
        ingestedAt: ingestedAtIso,
      }
    }

    const candidates = deduped.slice(0, MAX_AI_ITEMS)
    let verifiedEvents: VerifiedGroundedEvent[] = []
    let mode: 'rss-ai' | 'rss-direct' = 'rss-direct'
    let aiWarning: string | undefined

    // Optional AI enrichment strictly grounded in the indexed RSS items above.
    if (process.env.GEMINI_API_KEY) {
      const numbered = candidates
        .map(
          (it, i) =>
            `${i + 1}. [${it.publisher}] ${it.title}${it.contentSnippet ? ` — ${it.contentSnippet.slice(0, 180)}` : ''}`,
        )
        .join('\n')

      const prompt = `You are a geopolitical and macro news analyst. Analyze ONLY the numbered RSS headlines below.
Do NOT invent any event that is not in the list.
Do NOT estimate or fabricate percentage price movements.

HEADLINES:
${numbered}

Return ONLY a valid JSON array (no markdown fences). Include up to 15 globally significant items. Each element must reference an exact 1-based "sourceIndex":
{
  "sourceIndex": 1,
  "country": "primary affected country name",
  "lat": 0,
  "lon": 0,
  "impactLevel": "Critical" | "High" | "Medium" | "Low",
  "category": "Geopolitical" | "Central Bank" | "Macro" | "Political" | "Crisis" | "Sanctions" | "Earnings" | "Natural Disaster",
  "summary": "1-2 factual sentences strictly grounded in the headline/snippet, max 260 chars",
  "sentiment": "concise qualitative market tone, max 120 chars",
  "forexImpacts": [
    { "pair": "EUR/USD", "direction": 1, "magnitude": "Small", "reasoning": "brief qualitative rationale — NO percentages" }
  ]
}
If a headline has no clear FX implication, set "forexImpacts": []. Return [] if none are relevant.`

      try {
        const aiText = await analyzeWithGemini(prompt)
        const cleaned = aiText.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim()
        const match = cleaned.match(/\[[\s\S]*\]/)
        const parsed: unknown = match ? JSON.parse(match[0]) : []
        if (Array.isArray(parsed)) {
          const seenIds = new Set<string>()
          for (const raw of parsed) {
            if (!raw || typeof raw !== 'object') continue
            const verified = matchGroundedSource(
              raw as GroundedCandidateInput,
              candidates,
              ingestedAtIso,
            )
            if (!verified || seenIds.has(verified.docId)) continue
            seenIds.add(verified.docId)
            verifiedEvents.push(verified)
          }
          if (verifiedEvents.length > 0) {
            mode = 'rss-ai'
          }
        }
      } catch (err) {
        aiWarning = `AI enrichment unavailable (${err instanceof Error ? err.message.slice(0, 80) : 'error'}); ingested raw RSS items.`
      }
    } else {
      aiWarning = 'GEMINI_API_KEY not configured; ingested raw RSS items.'
    }

    // Backfill remaining slots (or full list if AI failed) with verified direct RSS items.
    const usedIds = new Set(verifiedEvents.map((e) => e.docId))
    const directFallback = buildDirectRssEvents(
      deduped.filter((it) => !usedIds.has(buildEventDocId(it.link))),
      ingestedAtIso,
    )
    if (verifiedEvents.length < 10) {
      verifiedEvents = [...verifiedEvents, ...directFallback].slice(0, MAX_SAVED_EVENTS)
    }

    if (verifiedEvents.length === 0) {
      return {
        success: false,
        reason: 'No RSS items could be geocoded with valid publication metadata',
        mode: 'none',
        feedsTotal: sources.length,
        feedsSucceeded: feeds.length,
        feedsFailed: failedCount,
        itemsParsed: rawItems.length,
        itemsDeduplicated: deduped.length,
        created: 0,
        aiWarning,
        ingestedAt: ingestedAtIso,
      }
    }

    // Write idempotently using URL-derived doc IDs so repeated runs never duplicate events.
    const batch = adminDb.batch()
    for (const ev of verifiedEvents) {
      const ref = adminDb.collection('events').doc(ev.docId)
      batch.set(
        ref,
        {
          headline: ev.headline,
          country: ev.country,
          lat: ev.lat,
          lon: ev.lon,
          coord_precision: ev.coordPrecision,
          impact_level: ev.impactLevel,
          category: ev.category,
          summary: ev.summary,
          sentiment: ev.sentiment,
          forex_impacts: ev.forexImpacts,
          confidence_score: ev.provenance === 'source-ai' ? 75 : 60,
          is_market_moving: ev.impactLevel === 'Critical' || ev.impactLevel === 'High',
          published_at: ev.publishedAt,
          ingested_at: ev.ingestedAt,
          expires_at: ev.expiresAt,
          source_url: ev.sourceUrl,
          publisher: ev.publisher,
          provenance: ev.provenance,
          created_by: ev.createdBy,
          created_at: ev.ingestedAt,
        },
        { merge: true },
      )
    }
    await batch.commit()

    // Remove legacy ungrounded synthetic seed/ai-auto rows once real source-backed events are live.
    await purgeLegacySeedRows()

    // Persist durable ingestion metadata
    await adminDb.collection('env_data_cache').doc(INGEST_META_DOC).set(
      {
        fetched_at: ingestedAtIso,
        expires_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
        mode,
        feeds_total: sources.length,
        feeds_succeeded: feeds.length,
        feeds_failed: failedCount,
        items_parsed: rawItems.length,
        items_deduplicated: deduped.length,
        items_created: verifiedEvents.length,
        ai_warning: aiWarning || null,
      },
      { merge: true },
    )

    return {
      success: true,
      mode,
      feedsTotal: sources.length,
      feedsSucceeded: feeds.length,
      feedsFailed: failedCount,
      itemsParsed: rawItems.length,
      itemsDeduplicated: deduped.length,
      created: verifiedEvents.length,
      aiWarning,
      ingestedAt: ingestedAtIso,
    }
  } finally {
    await releaseLease(INGEST_LOCK, lease.token)
  }
}
