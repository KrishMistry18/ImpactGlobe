'use client'

import useSWR from 'swr'
import { useGlobeStore } from '@/store/useGlobeStore'
import type { ForexApiResponse } from '@/store/types'

const fetcher = async (url: string): Promise<ForexApiResponse> => {
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) {
    throw new Error(`HTTP ${r.status}`)
  }
  return r.json()
}

/** Fetch cached forex pairs with explicit freshness metadata — refreshes every 60 seconds */
export function useForex() {
  const setForexPairs = useGlobeStore((s) => s.setForexPairs)
  const setForexMeta = useGlobeStore((s) => s.setForexMeta)

  const { data, error, isLoading, mutate } = useSWR<ForexApiResponse>(
    '/api/forex/pairs',
    fetcher,
    {
      refreshInterval: (current) => (current?.refreshing ? 15_000 : 60_000),
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      dedupingInterval: 20_000,
      onSuccess: (res) => {
        setForexPairs(Array.isArray(res?.pairs) ? res.pairs : [])
        setForexMeta({
          status: res?.status ?? 'unavailable',
          provider: res?.provider ?? 'Twelve Data',
          lastUpdated: res?.lastUpdated ?? null,
          quoteObservedAt: res?.quoteObservedAt ?? null,
          cacheAgeMinutes: res?.cacheAgeMinutes ?? null,
          quoteAgeMinutes: res?.quoteAgeMinutes ?? null,
          isStale: Boolean(res?.isStale),
          refreshing: Boolean(res?.refreshing),
          rateLimited: Boolean(res?.rateLimited),
          warning: res?.warning,
        })
      },
    },
  )

  return {
    pairs: Array.isArray(data?.pairs) ? data.pairs : [],
    status: error ? 'unavailable' : data?.status ?? 'unavailable',
    provider: data?.provider ?? 'Twelve Data',
    lastUpdated: data?.lastUpdated ?? null,
    quoteObservedAt: data?.quoteObservedAt ?? null,
    cacheAgeMinutes: data?.cacheAgeMinutes ?? null,
    quoteAgeMinutes: data?.quoteAgeMinutes ?? null,
    isStale: Boolean(error || data?.isStale),
    refreshing: Boolean(data?.refreshing),
    rateLimited: Boolean(data?.rateLimited),
    warning: error ? 'Unable to reach forex API.' : data?.warning,
    error,
    isLoading,
    refresh: mutate,
  }
}
