import { NextRequest, NextResponse } from 'next/server'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'
import { refreshStaleForexPairs } from '@/lib/forex/refresh'
import { MAJOR_PAIRS } from '@/lib/forex/twelvedata'

export const maxDuration = 60

/**
 * GET /api/forex/refresh
 * Authenticated forex cache refresh backed by Twelve Data free tier.
 * Accepts Vercel Cron (`Authorization: Bearer <CRON_SECRET>`), `x-cron-secret`, or `x-admin-secret`.
 */
export async function GET(request: NextRequest) {
  if (!isCronOrAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const isForced = request.nextUrl.searchParams.get('force') === '1'
  const allParam = request.nextUrl.searchParams.get('all') === '1'

  try {
    const outcome = await refreshStaleForexPairs({
      maxPairs: allParam ? MAJOR_PAIRS.length : 1,
      minAgeMinutes: 15,
      force: isForced,
      enforceCooldown: !isForced,
    })

    const status = outcome.rateLimited ? 429 : 200
    return NextResponse.json(
      {
        success: outcome.errors.length === 0,
        ...outcome,
      },
      { status, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('[Forex Refresh] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Forex refresh failed' }, { status: 500 })
  }
}
