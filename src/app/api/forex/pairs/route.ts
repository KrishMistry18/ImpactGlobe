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
 * Returns cached forex pairs with explicit separation between:
 *   - `providerTimestamp` / `quoteAgeMinutes`: when the provider actually observed the quote
 *   - `lastUpdated` / `cacheAgeMinutes`: when our server fetched and cached the quote
 *
 * Freshness status is derived from the QUOTE OBSERVATION timestamp whenever available,
 * so recently fetched daily/historical quotes are NEVER labeled `live`.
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
      const cacheFresh = classifyDataFreshness(p.lastUpdated, undefined, nowMs)
      // Derive freshness from actual provider quote observation timestamp when available.
      const observationIso = p.providerTimestamp || p.lastUpdated
      const quoteFresh = classifyDataFreshness(observationIso, undefined, nowMs)

      return {
        ...p,
        provider: p.provider || 'Twelve Data',
        freshness: quoteFresh.status,
        cacheAgeMinutes: cacheFresh.ageMinutes,
        quoteAgeMinutes: p.providerTimestamp ? quoteFresh.ageMinutes : null,
      }
    })

    // Cache fetch age (determines whether we should schedule a background refresh)
    const fetchTimes = pairs
      .map((p) => Date.parse(p.lastUpdated))
      .filter((t) => Number.isFinite(t))
    const oldestFetchIso = fetchTimes.length > 0 ? new Date(Math.min(...fetchTimes)).toISOString() : null
    const newestFetchIso = fetchTimes.length > 0 ? new Date(Math.max(...fetchTimes)).toISOString() : null
    const cacheFetchFreshness = classifyDataFreshness(oldestFetchIso, undefined, nowMs)

    // Quote observation age (determines truthfulness of LIVE / DELAYED / STALE / EXPIRED badge)
    const observedTimes = pairs
      .map((p) => Date.parse(p.providerTimestamp || p.lastUpdated))
      .filter((t) => Number.isFinite(t))
    const oldestObservedIso = observedTimes.length > 0 ? new Date(Math.min(...observedTimes)).toISOString() : null
    const newestObservedIso = observedTimes.length > 0 ? new Date(Math.max(...observedTimes)).toISOString() : null
    const overallQuoteFreshness = classifyDataFreshness(oldestObservedIso, undefined, nowMs)

    const isRateLimitedNow = Boolean(
      meta.rateLimitedUntil && Date.parse(meta.rateLimitedUntil) > nowMs,
    )

    const needsRefresh =
      pairs.length === 0 ||
      cacheFetchFreshness.ageMinutes === null ||
      cacheFetchFreshness.ageMinutes >= STALE_REFRESH_THRESHOLD_MIN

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
      status = overallQuoteFreshness.status
    }

    const isStale = status === 'stale' || status === 'expired' || status === 'rate_limited'
    const warning =
      status === 'unavailable'
        ? 'No cached forex quotes available yet.'
        : status === 'rate_limited'
          ? 'Twelve Data free-tier rate limit active — showing last known cached quotes.'
          : status === 'expired'
            ? 'One or more cached quotes are >24h old (NOT live prices).'
            : status === 'stale'
              ? 'Provider quote observations are delayed/stale (not live ticks). Note: free-tier Twelve Data quotes may reflect end-of-day bars.'
              : status === 'delayed'
                ? 'Delayed provider quote observations (not real-time tick data).'
                : undefined

    const payload: ForexApiResponse = {
      pairs,
      status,
      provider: 'Twelve Data',
      lastUpdated: newestFetchIso,
      quoteObservedAt: newestObservedIso,
      cacheAgeMinutes: cacheFetchFreshness.ageMinutes,
      quoteAgeMinutes: overallQuoteFreshness.ageMinutes,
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
        quoteObservedAt: null,
        cacheAgeMinutes: null,
        quoteAgeMinutes: null,
        isStale: true,
        refreshing: false,
        rateLimited: false,
        warning: 'Failed to load cached forex data.',
      } satisfies ForexApiResponse,
      { status: 500 },
    )
  }
}
