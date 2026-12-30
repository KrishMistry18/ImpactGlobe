import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase/admin'
import { fetchNewsDataEvents } from '@/lib/news/newsdata'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'
import { buildEventDocId } from '@/lib/news/provenance'

/**
 * GET /api/news/refresh
 * Privileged optional NewsData.io ingestion endpoint (requires NEWSDATA_API_KEY).
 * Requires valid CRON_SECRET or ADMIN_SECRET (fail-closed).
 */
export async function GET(request: NextRequest) {
  if (!isCronOrAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  const oneHourAgo = new Date(now.getTime() - 55 * 60 * 1000).toISOString()

  try {
    const snapshot = await adminDb
      .collection('events')
      .where('created_by', '==', 'rss-direct')
      .where('ingested_at', '>=', oneHourAgo)
      .limit(1)
      .get()

    if (!snapshot.empty && request.nextUrl.searchParams.get('force') !== '1') {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: 'Cache active — recent events already ingested',
      })
    }

    const newEvents = await fetchNewsDataEvents()
    if (newEvents.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No events returned from NewsData.io',
        created: 0,
      })
    }

    const capped = newEvents.slice(0, 20)
    const batch = adminDb.batch()
    const inserted: Array<{ id: string; headline: string; impactLevel: string }> = []

    for (const e of capped) {
      if (!e.sourceUrl) continue
      const docId = buildEventDocId(e.sourceUrl)
      const ref = adminDb.collection('events').doc(docId)
      batch.set(
        ref,
        {
          headline: e.headline,
          country: e.country,
          lat: e.lat,
          lon: e.lon,
          coord_precision: e.coordPrecision || 'country',
          impact_level: e.impactLevel,
          category: e.category,
          summary: e.summary,
          sentiment: e.sentiment,
          forex_impacts: e.forexImpacts,
          confidence_score: e.confidenceScore,
          is_market_moving: e.isMarketMoving,
          published_at: e.publishedAt,
          ingested_at: now.toISOString(),
          expires_at: e.expiresAt,
          created_at: now.toISOString(),
          source_url: e.sourceUrl,
          publisher: e.publisher || 'NewsData.io',
          provenance: 'source-rss',
          created_by: 'rss-direct',
        },
        { merge: true },
      )
      inserted.push({ id: docId, headline: e.headline, impactLevel: e.impactLevel })
    }

    await batch.commit()

    return NextResponse.json({
      success: true,
      created: inserted.length,
      events: inserted,
    })
  } catch (err) {
    console.error('[News Refresh] Error:', err instanceof Error ? err.message : 'unknown')
    return NextResponse.json({ error: 'News refresh failed' }, { status: 500 })
  }
}
