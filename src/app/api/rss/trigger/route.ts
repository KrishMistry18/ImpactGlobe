import { NextRequest, NextResponse } from 'next/server'
import { runGroundedRssIngest } from '@/lib/news/ingest'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'

export const maxDuration = 60

/**
 * POST/GET /api/rss/trigger
 * Authenticated manual trigger for source-grounded RSS ingestion.
 * Security fix: no longer forwards ADMIN_SECRET from an unauthenticated route.
 */
async function handleTrigger(request: NextRequest) {
  if (!isCronOrAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const isForced = request.nextUrl.searchParams.get('force') === '1'

  try {
    const result = await runGroundedRssIngest({ force: isForced })
    return NextResponse.json(result, {
      status: result.success ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    console.error('[RSS Trigger] Failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Failed to trigger ingestion' }, { status: 500 })
  }
}

export const GET = handleTrigger
export const POST = handleTrigger
