import { NextRequest, NextResponse } from 'next/server'
import { runGroundedRssIngest } from '@/lib/news/ingest'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'

export const maxDuration = 60

/**
 * GET /api/rss/poll
 * Privileged source-grounded RSS ingestion endpoint.
 * Requires valid CRON_SECRET (Bearer or x-cron-secret) or ADMIN_SECRET (x-admin-secret).
 */
export async function GET(request: NextRequest) {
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
    console.error('[RSS Poll] Fatal error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'RSS poll failed' }, { status: 500 })
  }
}
