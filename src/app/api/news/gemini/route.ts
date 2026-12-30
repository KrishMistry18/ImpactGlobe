import { NextRequest, NextResponse } from 'next/server'
import { runGroundedRssIngest } from '@/lib/news/ingest'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'
import { isDurableRateLimited } from '@/lib/security/locks'

export const maxDuration = 60

/**
 * GET /api/news/gemini
 * Deprecated route path retained for compatibility — now delegates exclusively
 * to source-grounded RSS ingestion (`runGroundedRssIngest`).
 *
 * - NEVER generates fictitious events from LLM memory
 * - NEVER inserts static seed/demo events into the live database
 * - Requires CRON_SECRET or ADMIN_SECRET for `?force=1`
 */
export async function GET(request: NextRequest) {
  const isForced = request.nextUrl.searchParams.get('force') === '1'
  const isAuthed = isCronOrAdminAuthorized(request)

  if (isForced && !isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Non-admin callers are durably rate-limited and gated by the 30-min ingestion cooldown.
  if (!isAuthed) {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const limited = await isDurableRateLimited(`news-ingest-${ip}`, {
      maxRequests: 4,
      windowMs: 60_000,
    })
    if (limited) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    }
  }

  try {
    const result = await runGroundedRssIngest({
      force: isForced && isAuthed,
      minGapMs: 30 * 60_000,
    })
    return NextResponse.json(result, {
      status: result.success ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    console.error('[News Ingest] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json(
      { success: false, error: 'Source-grounded ingestion failed' },
      { status: 500 },
    )
  }
}
