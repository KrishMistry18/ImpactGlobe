import { NextRequest, NextResponse } from 'next/server'
import { getForexPairFromCache } from '@/lib/forex/cache'
import { MAJOR_PAIRS } from '@/lib/forex/twelvedata'
import { isDurableRateLimited } from '@/lib/security/locks'

/**
 * GET /api/forex/sparkline/[pair]
 * Returns cached 24h hourly sparkline data for a supported forex pair.
 * Security fix: reads from Firestore cache instead of allowing anonymous
 * pass-through calls to burn the Twelve Data free-tier quota.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ pair: string }> },
) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const limited = await isDurableRateLimited(`forex-spark-${ip}`, {
    maxRequests: 60,
    windowMs: 60_000,
  })
  if (limited) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
  }

  try {
    const { pair } = await params
    const normalizedPair =
      pair.length === 6 && /^[A-Za-z]{6}$/.test(pair)
        ? `${pair.slice(0, 3)}/${pair.slice(3)}`.toUpperCase()
        : pair.replace('-', '/').toUpperCase()

    if (!MAJOR_PAIRS.includes(normalizedPair)) {
      return NextResponse.json(
        { error: 'Unsupported pair. Supported pairs: ' + MAJOR_PAIRS.join(', ') },
        { status: 400 },
      )
    }

    const cached = await getForexPairFromCache(normalizedPair)
    if (!cached) {
      return NextResponse.json({ error: 'Sparkline not available' }, { status: 404 })
    }

    return NextResponse.json(
      {
        pair: normalizedPair,
        interval: '1h',
        dataPoints: cached.sparklineData.length,
        data: cached.sparklineData,
        lastUpdated: cached.lastUpdated,
        provider: cached.provider || 'Twelve Data',
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('[Sparkline] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Failed to load sparkline data' }, { status: 500 })
  }
}
