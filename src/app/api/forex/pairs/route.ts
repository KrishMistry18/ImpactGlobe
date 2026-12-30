import { NextResponse, after } from 'next/server'
import { getCachedForexPairs, getTopMovers } from '@/lib/forex/cache'
import { getForexRefreshMeta, refreshStaleForexPairs } from '@/lib/forex/refresh'
import { classifyDataFreshness } from '@/lib/news/provenance'
import type { ForexApiResponse, ForexPair, ForexStatus } from '@/store/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const STALE_REFRESH_THRESHOLD_MIN = 60

/**
 * GET /api/forex/pairs
 * Returns cached forex pairs with explicit freshness metadata.
 * When data is stale (>60m) and TWELVE_DATA_API_KEY is configured, schedules
 * a single-pair, Firestore-leased, cooldown-protected refresh via `after()`
 * so free-tier quota (8 req/min, 800 credits/day) cannot be exhausted.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const topParam = searchParams.get('top')

    const metaPromise = getForexRefreshMeta()
    let rawPairs: ForexPair[]
    if (topParam) {
      const limit = parseInt(topParam, 10)
      if (isNaN(limit) || limit < 1 || limit > 20) {
        return NextResponse.json(
          { error: 'Invalid top parameter (must be 1-20)' },
          { status: 400 },
        )
      }
      rawPairs = await getTopMovers(limit)
    } else {
      rawPairs = await getCachedForexPairs()
    }
    const meta = await metaPromise

    const nowMs = Date.now()
    const pairs: ForexPair[] = rawPairs.map((p) => {
      const fresh = classifyDataFreshness(p.lastUpdated, undefined, nowMs)
      return {
        ...p,
        provider: p.provider || 'Twelve Data',
        freshness: fresh.status,
        cacheAgeMinutes: fresh.ageMinutes,
      }
    })

    // Determine overall panel freshness using the oldest pair timestamp
    const validTimes = pairs
      .map((p) => Date.parse(p.lastUpdated))
      .filter((t) => Number.isFinite(t))
    const oldestIso = validTimes.length > 0 ? new Date(Math.min(...validTimes)).toISOString() : null
    const newestIso = validTimes.length > 0 ? new Date(Math.max(...validTimes)).toISOString() : null
    const overallFreshness = classifyDataFreshness(oldestIso, undefined, nowMs)

    const isRateLimitedNow = Boolean(
      meta.rateLimitedUntil && Date.parse(meta.rateLimitedUntil) > nowMs,
    )

    const needsRefresh =
      pairs.length === 0 ||
      overallFreshness.ageMinutes === null ||
      overallFreshness.ageMinutes >= STALE_REFRESH_THRESHOLD_MIN

    let refreshing = false
    if (needsRefresh && !isRateLimitedNow && process.env.TWELVE_DATA_API_KEY) {
      refreshing = true
      after(async () => {
        try {
          await refreshStaleForexPairs({
            maxPairs: 1,
            minAgeMinutes: STALE_REFRESH_THRESHOLD_MIN,
            enforceCooldown: true,
          })
        } catch (err) {
          console.warn('[Forex] Background refresh failed:', err instanceof Error ? err.message : 'unknown')
        }
      })
    }

    let status: ForexStatus
    if (pairs.length === 0) {
      status = isRateLimitedNow ? 'rate_limited' : 'unavailable'
    } else if (isRateLimitedNow) {
      status = 'rate_limited'
    } else {
      status = overallFreshness.status
    }

    const isStale = status === 'stale' || status === 'expired' || status === 'rate_limited'
    const warning =
      status === 'unavailable'
        ? 'No cached forex quotes available yet.'
        : status === 'rate_limited'
          ? 'Twelve Data free-tier rate limit active — showing last known cached quotes.'
          : status === 'expired'
            ? 'Cached quotes are more than 24 hours old and are NOT live prices.'
            : status === 'stale'
              ? 'Cached quotes are stale (>2h old).'
              : undefined

    const payload: ForexApiResponse = {
      pairs,
      status,
      provider: 'Twelve Data',
      lastUpdated: newestIso,
      cacheAgeMinutes: overallFreshness.ageMinutes,
      isStale,
      refreshing,
      rateLimited: isRateLimitedNow,
      warning,
    }

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    })
  } catch (error) {
    console.error('[Forex Pairs] Error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json(
      {
        pairs: [],
        status: 'unavailable',
        provider: 'Twelve Data',
        lastUpdated: null,
        cacheAgeMinutes: null,
        isStale: true,
        refreshing: false,
        rateLimited: false,
        warning: 'Failed to load cached forex data.',
      } satisfies ForexApiResponse,
      { status: 500 },
    )
  }
}
