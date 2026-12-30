import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase/admin'
import { authorizeEventAdmin } from '@/lib/security/eventAuth'
import { sanitizePublicEvent, validatePatchEventBody } from '@/lib/security/eventValidation'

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
    return NextResponse.json(
      sanitizePublicEvent(docSnap.id, docSnap.data()! as Record<string, unknown>),
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } },
    )
  } catch (error) {
    console.error('[Event GET] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/events/[id]
 * Administrator-only deletion with atomic private audit log write.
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
 * - Preserves original RSS publication timestamps, source_url, publisher, provenance, and created_by.
 * - Stores actor identity/email EXCLUSIVELY in private `event_audit_log` atomically.
 * - Never writes or exposes administrator identity fields on the public event document.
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
    return NextResponse.json(
      sanitizePublicEvent(updatedDoc.id, updatedDoc.data()! as Record<string, unknown>),
    )
  } catch (error) {
    console.error('[Event PATCH] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
