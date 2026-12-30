import { NextRequest, NextResponse } from 'next/server'
import { adminDb, adminAuth } from '@/lib/firebase/admin'
import { isAllowedSourceUrl } from '@/lib/security/auth'
import { VALID_CATEGORIES, VALID_IMPACT_LEVELS } from '@/lib/news/provenance'

function normalizeConfidence(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return 0
  return n <= 1 ? Math.round(n * 100) : Math.min(100, Math.round(n))
}

function serializeEvent(id: string, data: FirebaseFirestore.DocumentData) {
  return {
    id,
    headline: data.headline,
    country: data.country,
    lat: Number(data.lat),
    lon: Number(data.lon),
    coordPrecision: data.coord_precision || undefined,
    impactLevel: data.impact_level,
    category: data.category,
    summary: data.summary,
    sentiment: data.sentiment,
    forexImpacts: Array.isArray(data.forex_impacts) ? data.forex_impacts : [],
    confidenceScore: normalizeConfidence(data.confidence_score),
    isMarketMoving: Boolean(data.is_market_moving),
    publishedAt: data.published_at,
    ingestedAt: data.ingested_at || undefined,
    expiresAt: data.expires_at,
    sourceUrl:
      typeof data.source_url === 'string' && isAllowedSourceUrl(data.source_url)
        ? data.source_url
        : undefined,
    publisher: data.publisher || undefined,
    provenance: data.provenance || undefined,
    createdBy: data.created_by,
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    if (!id || id.length > 128) {
      return NextResponse.json({ error: 'Invalid event ID' }, { status: 400 })
    }
    const docSnap = await adminDb.collection('events').doc(id).get()
    if (!docSnap.exists) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    return NextResponse.json(serializeEvent(docSnap.id, docSnap.data()!), {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    })
  } catch (error) {
    console.error('[Event GET] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    try {
      await adminAuth.verifyIdToken(authHeader.slice(7).trim())
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const ref = adminDb.collection('events').doc(id)
    const snap = await ref.get()
    if (!snap.exists) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    await ref.delete()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Event DELETE] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    try {
      await adminAuth.verifyIdToken(authHeader.slice(7).trim())
    } catch {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const ref = adminDb.collection('events').doc(id)
    const snap = await ref.get()
    if (!snap.exists) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const body = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const updates: Record<string, unknown> = {}
    if (body.headline !== undefined) {
      if (typeof body.headline !== 'string' || !body.headline.trim() || body.headline.length > 200) {
        return NextResponse.json({ error: 'Invalid headline' }, { status: 400 })
      }
      updates.headline = body.headline.trim()
    }
    if (body.country !== undefined) {
      if (typeof body.country !== 'string' || !body.country.trim() || body.country.length > 100) {
        return NextResponse.json({ error: 'Invalid country' }, { status: 400 })
      }
      updates.country = body.country.trim()
    }
    if (body.lat !== undefined) {
      const lat = Number(body.lat)
      if (!Number.isFinite(lat) || Math.abs(lat) > 90) {
        return NextResponse.json({ error: 'Invalid lat' }, { status: 400 })
      }
      updates.lat = lat
    }
    if (body.lon !== undefined) {
      const lon = Number(body.lon)
      if (!Number.isFinite(lon) || Math.abs(lon) > 180) {
        return NextResponse.json({ error: 'Invalid lon' }, { status: 400 })
      }
      updates.lon = lon
    }
    if (body.impactLevel !== undefined) {
      if (!VALID_IMPACT_LEVELS.has(body.impactLevel)) {
        return NextResponse.json({ error: 'Invalid impactLevel' }, { status: 400 })
      }
      updates.impact_level = body.impactLevel
    }
    if (body.category !== undefined) {
      if (!VALID_CATEGORIES.has(body.category)) {
        return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
      }
      updates.category = body.category
    }
    if (body.summary !== undefined) {
      if (typeof body.summary !== 'string' || body.summary.length > 1000) {
        return NextResponse.json({ error: 'Invalid summary' }, { status: 400 })
      }
      updates.summary = body.summary.trim()
    }
    if (body.sentiment !== undefined) {
      if (typeof body.sentiment !== 'string' || body.sentiment.length > 300) {
        return NextResponse.json({ error: 'Invalid sentiment' }, { status: 400 })
      }
      updates.sentiment = body.sentiment.trim()
    }
    if (body.confidenceScore !== undefined) {
      updates.confidence_score = normalizeConfidence(body.confidenceScore)
    }
    if (body.isMarketMoving !== undefined) {
      updates.is_market_moving = Boolean(body.isMarketMoving)
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid update fields supplied' }, { status: 400 })
    }

    await ref.update(updates)
    const updatedDoc = await ref.get()
    return NextResponse.json(serializeEvent(updatedDoc.id, updatedDoc.data()!))
  } catch (error) {
    console.error('[Event PATCH] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
