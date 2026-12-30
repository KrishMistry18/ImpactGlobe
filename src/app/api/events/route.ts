import { NextRequest, NextResponse } from 'next/server'
import { adminDb, adminAuth } from '@/lib/firebase/admin'
import { isAllowedSourceUrl } from '@/lib/security/auth'
import { VALID_CATEGORIES, VALID_IMPACT_LEVELS } from '@/lib/news/provenance'
import type { EventCategory, ImpactLevel } from '@/store/types'

export const dynamic = 'force-dynamic'

function normalizeConfidence(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return 0
  return n <= 1 ? Math.round(n * 100) : Math.min(100, Math.round(n))
}

/**
 * GET /api/events
 * Fetch active events with optional filters.
 * Note: Synthetic seed/demo rows are excluded from live API responses unless
 * explicitly inspected via `?include_demo=1`.
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const timeRange = searchParams.get('timeRange') || '48h'
    const category = searchParams.get('category')
    const impactLevel = searchParams.get('impactLevel')
    const country = searchParams.get('country')
    const includeExpired = searchParams.get('include_expired') === 'true'
    const includeDemo = searchParams.get('include_demo') === '1'

    const hoursMap: Record<string, number> = {
      '1h': 1,
      '6h': 6,
      '24h': 24,
      '48h': 48,
      '72h': 72,
    }
    const hours = hoursMap[timeRange] || 48
    const nowIso = new Date().toISOString()
    const threshold = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()

    let eventsRef: FirebaseFirestore.Query = adminDb
      .collection('events')
      .where('published_at', '>=', threshold)
      .orderBy('published_at', 'desc')
      .limit(200)

    if (category && VALID_CATEGORIES.has(category as EventCategory)) {
      eventsRef = eventsRef.where('category', '==', category)
    }
    if (impactLevel && VALID_IMPACT_LEVELS.has(impactLevel as ImpactLevel)) {
      eventsRef = eventsRef.where('impact_level', '==', impactLevel)
    }
    if (country) {
      eventsRef = eventsRef.where('country', '==', country.slice(0, 80))
    }

    const snapshot = await eventsRef.get()
    let data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Record<string, unknown>)

    // Fix: filter out truly expired events (expires_at >= now), previously inverted!
    if (!includeExpired) {
      data = data.filter((row) => !row.expires_at || String(row.expires_at) >= nowIso)
    }

    // Never leak static seed/demo rows as live events.
    if (!includeDemo) {
      data = data.filter((row) => row.created_by !== 'seed-fallback' && row.provenance !== 'demo')
    }

    const events = data.map((row) => {
      const sourceUrl =
        typeof row.source_url === 'string' && isAllowedSourceUrl(row.source_url)
          ? row.source_url
          : undefined
      const createdBy = String(row.created_by || 'manual')
      const provenance =
        typeof row.provenance === 'string'
          ? row.provenance
          : createdBy === 'seed-fallback'
            ? 'demo'
            : createdBy === 'rss-ai'
              ? 'source-ai'
              : createdBy === 'rss-direct'
                ? 'source-rss'
                : sourceUrl
                  ? 'source-rss'
                  : 'legacy-ai'

      return {
        id: row.id,
        headline: String(row.headline || ''),
        country: String(row.country || 'Unknown'),
        lat: Number(row.lat),
        lon: Number(row.lon),
        coordPrecision: row.coord_precision || undefined,
        impactLevel: row.impact_level,
        category: row.category,
        summary: String(row.summary || ''),
        sentiment: String(row.sentiment || ''),
        forexImpacts: Array.isArray(row.forex_impacts) ? row.forex_impacts : [],
        confidenceScore: normalizeConfidence(row.confidence_score),
        isMarketMoving: Boolean(row.is_market_moving),
        publishedAt: String(row.published_at || ''),
        ingestedAt: typeof row.ingested_at === 'string' ? row.ingested_at : undefined,
        expiresAt: String(row.expires_at || ''),
        sourceUrl,
        publisher: typeof row.publisher === 'string' ? row.publisher : undefined,
        provenance,
        createdBy,
      }
    })

    return NextResponse.json(events, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' },
    })
  } catch (error) {
    console.error('[Events GET] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/events
 * Create a manually verified event (Firebase ID token required + strict validation).
 */
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const token = authHeader.slice(7).trim()
    try {
      await adminAuth.verifyIdToken(token)
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const headline = typeof body.headline === 'string' ? body.headline.trim() : ''
    const country = typeof body.country === 'string' ? body.country.trim() : ''
    const summary = typeof body.summary === 'string' ? body.summary.trim() : ''
    const sentiment = typeof body.sentiment === 'string' ? body.sentiment.trim() : ''
    const lat = Number(body.lat)
    const lon = Number(body.lon)

    if (!headline || headline.length > 200) {
      return NextResponse.json({ error: 'Invalid headline' }, { status: 400 })
    }
    if (!country || country.length > 100) {
      return NextResponse.json({ error: 'Invalid country' }, { status: 400 })
    }
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) {
      return NextResponse.json({ error: 'Invalid coordinates' }, { status: 400 })
    }
    if (!VALID_IMPACT_LEVELS.has(body.impactLevel)) {
      return NextResponse.json({ error: 'Invalid impactLevel' }, { status: 400 })
    }
    if (!VALID_CATEGORIES.has(body.category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
    }
    if (!summary || summary.length > 1000) {
      return NextResponse.json({ error: 'Invalid summary' }, { status: 400 })
    }
    if (!sentiment || sentiment.length > 300) {
      return NextResponse.json({ error: 'Invalid sentiment' }, { status: 400 })
    }
    if (body.sourceUrl && !isAllowedSourceUrl(body.sourceUrl)) {
      return NextResponse.json({ error: 'Invalid sourceUrl protocol' }, { status: 400 })
    }

    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()

    const newEvent = {
      headline,
      country,
      lat,
      lon,
      coord_precision: 'exact',
      impact_level: body.impactLevel,
      category: body.category,
      summary,
      sentiment,
      forex_impacts: Array.isArray(body.forexImpacts) ? body.forexImpacts.slice(0, 5) : [],
      confidence_score: normalizeConfidence(body.confidenceScore ?? 0),
      is_market_moving: Boolean(body.isMarketMoving),
      published_at: nowIso,
      ingested_at: nowIso,
      expires_at: expiresAt,
      source_url: body.sourceUrl ? String(body.sourceUrl).trim() : null,
      publisher: typeof body.publisher === 'string' ? body.publisher.trim().slice(0, 100) : null,
      provenance: 'manual',
      created_by: 'manual',
    }

    const docRef = await adminDb.collection('events').add(newEvent)
    return NextResponse.json({ id: docRef.id, ...newEvent }, { status: 201 })
  } catch (error) {
    console.error('[Events POST] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
