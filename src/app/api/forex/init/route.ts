import { NextRequest, NextResponse } from 'next/server'
import { isAdminAuthorized } from '@/lib/security/auth'
import { refreshStaleForexPairs } from '@/lib/forex/refresh'
import { MAJOR_PAIRS } from '@/lib/forex/twelvedata'

export const maxDuration = 60

/**
 * GET /api/forex/init
 * Admin-only endpoint to initialize all 5 major forex pairs (10 API credits).
 */
export async function GET(request: NextRequest) {
  if (!isAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const outcome = await refreshStaleForexPairs({
      maxPairs: MAJOR_PAIRS.length,
      minAgeMinutes: 0,
      force: true,
      enforceCooldown: false,
    })

    return NextResponse.json(
      {
        success: outcome.errors.length === 0,
        message: `Initialized ${outcome.updated.length}/${MAJOR_PAIRS.length} pairs`,
        ...outcome,
      },
      { status: outcome.rateLimited ? 429 : 200, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('[Forex Init] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Forex initialization failed' }, { status: 500 })
  }
}
