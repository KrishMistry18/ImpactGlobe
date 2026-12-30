import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase/admin'
import { isAllowedSourceUrl } from '@/lib/security/auth'
import { authorizeEventAdmin } from '@/lib/security/eventAuth'
import {
  ALLOWED_CATEGORIES,
  ALLOWED_IMPACT_LEVELS,
  validateCreateEventBody,
} from '@/lib/security/eventValidation'
import type { EventCategory, ImpactLevel } from '@/store/types'

export const dynamic = 'force-dynamic'

function normalizeHeuristicScore(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return 0
  return n <= 1 ? Math.round(n * 100) : Math.min(100, Math.round(n))
}

/**
 * GET /api/events
 * Fetch active source-backed events with optional filters.
 * - Synthetic seed/demo rows are excluded unless `?include_demo=1`.
 * - Unverified manual submissions are excluded from the default source-backed
 *   feed unless `?include_manual=1`.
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
    const includeManual = searchParams.get('include_manual') === '1'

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

    if (category && ALLOWED_CATEGORIES.has(category as EventCategory)) {
      eventsRef = eventsRef.where('category', '==', category)
    }
    if (impactLevel && ALLOWED_IMPACT_LEVELS.has(impactLevel as ImpactLevel)) {
      eventsRef = eventsRef.where('impact_level', '==', impactLevel)
    }
    if (country) {
      eventsRef = eventsRef.where('country', '==', country.slice(0, 80))
    }

    const snapshot = await eventsRef.get()
    let data = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Record<string, unknown>)

    if (!includeExpired) {
      data = data.filter((row) => !row.expires_at || String(row.expires_at) >= nowIso)
    }
    if (!includeDemo) {
      data = data.filter((row) => row.created_by !== 'seed-fallback' && row.provenance !== 'demo')
    }
    if (!includeManual) {
      data = data.filter((row) => row.created_by !== 'manual' && row.provenance !== 'manual')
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
                : createdBy === 'manual'
                  ? 'manual'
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
        confidenceScore: normalizeHeuristicScore(row.confidence_score),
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
 * Administrator-only endpoint to record a manual submission.
 * - Returns 401 for missing/invalid credentials, 403 for authenticated non-admin users.
 * - Stored separately from the source-backed RSS feed (`provenance: 'manual'`).
 * - Records actor identity and audit timestamps server-side.
 */
export async function POST(request: NextRequest) {
  const auth = await authorizeEventAdmin(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = validateCreateEventBody(rawBody)
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }

  try {
    const nowIso = new Date().toISOString()
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()
    const v = parsed.data

    const newEvent = {
      headline: v.headline,
      country: v.country,
      lat: v.lat,
      lon: v.lon,
      coord_precision: 'exact',
      impact_level: v.impactLevel,
      category: v.category,
      summary: v.summary,
      sentiment: v.sentiment,
      forex_impacts: v.forexImpacts,
      confidence_score: 0, // Heuristic field only — never a calibrated probability
      is_market_moving: v.isMarketMoving,
      published_at: nowIso,
      ingested_at: nowIso,
      expires_at: expiresAt,
      source_url: v.sourceUrl,
      publisher: v.publisher,
      provenance: 'manual',
      verification_status: 'unverified-manual',
      created_by: 'manual',
      actor_uid: auth.actor.uid,
      actor_email: auth.actor.email,
      actor_role: auth.actor.role,
      audit_at: nowIso,
    }

    const docRef = await adminDb.collection('events').add(newEvent)
    return NextResponse.json({ id: docRef.id, ...newEvent }, { status: 201 })
  } catch (error) {
    console.error('[Events POST] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
