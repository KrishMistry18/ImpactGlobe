import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/lib/firebase/admin'
import { FieldPath } from 'firebase-admin/firestore'
import { isAdminAuthorized } from '@/lib/security/auth'

async function clearCache(type: string) {
  let query: FirebaseFirestore.Query = adminDb.collection('env_data_cache')
  if (type !== 'all') {
    query = query
      .where(FieldPath.documentId(), '>=', type)
      .where(FieldPath.documentId(), '<', type + '\uf8ff')
  }

  const snapshot = await query.get()
  const batch = adminDb.batch()
  let count = 0

  snapshot.docs.forEach((doc) => {
    if (type === 'all' && doc.id === 'cleanup_last_run') return
    batch.delete(doc.ref)
    count++
  })

  if (count > 0) {
    await batch.commit()
  }
  return count
}

/**
 * DELETE /api/env/clear-cache?type=aqi
 * Admin-only endpoint (fail-closed timing-safe auth).
 */
export async function DELETE(request: NextRequest) {
  if (!isAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const type = (request.nextUrl.searchParams.get('type') || 'all').replace(/[^a-zA-Z0-9_-]/g, '')
  if (!type) {
    return NextResponse.json({ error: 'Invalid cache type' }, { status: 400 })
  }

  try {
    const count = await clearCache(type)
    return NextResponse.json({ success: true, deleted: count, type })
  } catch (error) {
    console.error('[Clear Cache] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Failed to clear cache' }, { status: 500 })
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 })
}
