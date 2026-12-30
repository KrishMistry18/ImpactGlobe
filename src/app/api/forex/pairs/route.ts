import { NextResponse, after } from 'next/server'
import { getCachedForexPairs, getTopMovers } from '@/lib/forex/cache'
import { getForexRefreshMeta, refreshStaleForexPairs } from '@/lib/forex/refresh'
import { resolveForexFreshness } from '@/lib/forex/freshness'
import { classifyDataFreshness } from '@/lib/news/provenance'
import type { ForexApiResponse, ForexPair, ForexStatus } from '@/store/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const STALE_REFRESH_THRESHOLD_MIN = 60

/**
 * GET /api/forex/pairs
 * Returns cached forex pairs with honest freshness derived from provider observation
 * timestamps (`providerTimestamp`). Missing observation timestamps can NEVER produce
 * a `live` or `delayed` status solely because the cache was recently fetched.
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
      const fresh = resolveForexFreshness(p.providerTimestamp, p.lastUpdated, nowMs)
      return {
        ...p,
        provider: p.provider || 'Twelve Data',
        freshness: fresh.status,
        cacheAgeMinutes: fresh.cacheAgeMinutes,
        quoteAgeMinutes: fresh.quoteAgeMinutes,
      }
    })

    // Cache fetch age (determines whether we should schedule a background refresh)
    const fetchTimes = pairs
      .map((p) => Date.parse(p.lastUpdated))
      .filter((t) => Number.isFinite(t))
    const oldestFetchIso = fetchTimes.length > 0 ? new Date(Math.min(...fetchTimes)).toISOString() : null
    const newestFetchIso = fetchTimes.length > 0 ? new Date(Math.max(...fetchTimes)).toISOString() : null
    const cacheFetchFreshness = classifyDataFreshness(oldestFetchIso, undefined, nowMs)

    // Aggregate observation freshness across ALL pairs (missing timestamp => never live!)
    const rank: Record<ForexStatus, number> = {
      live: 0,
      delayed: 1,
      stale: 2,
      expired: 3,
      rate_limited: 4,
      unavailable: 5,
    }
    let worstStatus: ForexStatus = pairs.length > 0 ? 'live' : 'unavailable'
    for (const p of pairs) {
      const st = p.freshness ?? 'unavailable'
      if (rank[st] > rank[worstStatus]) worstStatus = st
    }

    const validObservedTimes = pairs
      .map((p) => (p.providerTimestamp ? Date.parse(p.providerTimestamp) : NaN))
      .filter((t) => Number.isFinite(t))
    const newestObservedIso =
      validObservedTimes.length > 0 ? new Date(Math.max(...validObservedTimes)).toISOString() : null
    const oldestObservedIso =
      validObservedTimes.length > 0 ? new Date(Math.min(...validObservedTimes)).toISOString() : null
    const oldestObservedAge = classifyDataFreshness(oldestObservedIso, undefined, nowMs).ageMinutes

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

    const status: ForexStatus = isRateLimitedNow ? 'rate_limited' : worstStatus
    const isStale = status === 'stale' || status === 'expired' || status === 'rate_limited'
    const warning =
      status === 'unavailable'
        ? 'No cached forex quotes available yet.'
        : status === 'rate_limited'
          ? 'Twelve Data free-tier rate limit active — showing last known cached quotes.'
          : status === 'expired'
            ? 'One or more cached quotes are >24h old (NOT live prices).'
            : status === 'stale'
              ? 'Provider quote observations are stale or missing observation timestamps (not live ticks).'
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
      quoteAgeMinutes: oldestObservedAge,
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
