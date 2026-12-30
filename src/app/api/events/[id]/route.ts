import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase/admin'
import { isAllowedSourceUrl } from '@/lib/security/auth'
import { authorizeEventAdmin } from '@/lib/security/eventAuth'
import { validatePatchEventBody } from '@/lib/security/eventValidation'

function normalizeHeuristicScore(raw: unknown): number {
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
    confidenceScore: normalizeHeuristicScore(data.confidence_score),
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

/**
 * DELETE /api/events/[id]
 * Administrator-only deletion with audit log write.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await authorizeEventAdmin(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const { id } = await params
    if (!id || id.length > 128) {
      return NextResponse.json({ error: 'Invalid event ID' }, { status: 400 })
    }
    const ref = adminDb.collection('events').doc(id)
    const snap = await ref.get()
    if (!snap.exists) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const nowIso = new Date().toISOString()
    const batch = adminDb.batch()
    batch.delete(ref)
    batch.set(adminDb.collection('event_audit_log').doc(), {
      action: 'delete',
      event_id: id,
      actor_uid: auth.actor.uid,
      actor_email: auth.actor.email,
      actor_role: auth.actor.role,
      audit_at: nowIso,
    })
    await batch.commit()

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Event DELETE] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * PATCH /api/events/[id]
 * Administrator-only editorial update.
 * Preserves original RSS publication timestamps, source_url, publisher, provenance, and created_by.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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

  const parsed = validatePatchEventBody(rawBody)
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }

  try {
    const { id } = await params
    if (!id || id.length > 128) {
      return NextResponse.json({ error: 'Invalid event ID' }, { status: 400 })
    }
    const ref = adminDb.collection('events').doc(id)
    const snap = await ref.get()
    if (!snap.exists) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const nowIso = new Date().toISOString()
    const updates = {
      ...parsed.data,
      updated_at: nowIso,
      updated_by_uid: auth.actor.uid,
      updated_by_email: auth.actor.email,
      updated_by_role: auth.actor.role,
    }

    const batch = adminDb.batch()
    batch.update(ref, updates)
    batch.set(adminDb.collection('event_audit_log').doc(), {
      action: 'patch',
      event_id: id,
      fields: Object.keys(parsed.data),
      actor_uid: auth.actor.uid,
      actor_email: auth.actor.email,
      actor_role: auth.actor.role,
      audit_at: nowIso,
    })
    await batch.commit()

    const updatedDoc = await ref.get()
    return NextResponse.json(serializeEvent(updatedDoc.id, updatedDoc.data()!))
  } catch (error) {
    console.error('[Event PATCH] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
