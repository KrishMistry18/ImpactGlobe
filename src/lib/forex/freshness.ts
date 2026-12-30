import { classifyDataFreshness } from '../news/provenance.ts'
import type { ForexStatus } from '../../store/types.ts'

export interface ForexFreshnessResult {
  status: ForexStatus
  cacheAgeMinutes: number | null
  quoteAgeMinutes: number | null
  observationKnown: boolean
}

/**
 * Determine honest forex quote freshness from provider observation time vs cache fetch time.
 *
 * Integrity guarantee:
 * - When `providerTimestamp` is present and valid, freshness reflects actual observation age.
 * - When `providerTimestamp` is missing or invalid, freshness can NEVER be `live` or `delayed`
 *   solely because the server recently fetched the row (`stale` at best, `expired` if >24h,
 *   or `unavailable` if no valid timestamp exists).
 */
export function resolveForexFreshness(
  providerTimestamp: string | null | undefined,
  lastUpdated: string | null | undefined,
  nowMs = Date.now(),
): ForexFreshnessResult {
  const cacheFresh = classifyDataFreshness(lastUpdated, undefined, nowMs)
  const hasValidProviderTs =
    typeof providerTimestamp === 'string' && Number.isFinite(Date.parse(providerTimestamp))

  if (hasValidProviderTs) {
    const quoteFresh = classifyDataFreshness(providerTimestamp, undefined, nowMs)
    return {
      status: quoteFresh.status,
      cacheAgeMinutes: cacheFresh.ageMinutes,
      quoteAgeMinutes: quoteFresh.ageMinutes,
      observationKnown: true,
    }
  }

  // Observation timestamp unknown — never label as live or delayed based on fetch time.
  const clampedStatus: ForexStatus =
    cacheFresh.status === 'live' || cacheFresh.status === 'delayed'
      ? 'stale'
      : cacheFresh.status

  return {
    status: clampedStatus,
    cacheAgeMinutes: cacheFresh.ageMinutes,
    quoteAgeMinutes: null,
    observationKnown: false,
  }
}
