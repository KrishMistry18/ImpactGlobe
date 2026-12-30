import { adminDb } from '@/lib/firebase/admin'
import {
  MAJOR_PAIRS,
  getForexQuote,
  getForexTimeSeries,
  calculate24hChange,
  extractSparklineData,
} from '@/lib/forex/twelvedata'
import { getForexPairFromCache, updateForexPairCache } from '@/lib/forex/cache'
import { acquireLease, releaseLease } from '@/lib/security/locks'

const FOREX_LOCK = 'forex_refresh_lock'
const FOREX_META_DOC = 'forex_refresh_meta'
const LOCK_TTL_MS = 45_000
const MIN_AUTO_COOLDOWN_MS = 5 * 60_000 // Max 1 auto refresh every 5 min (well under 800 credits/day)

export interface ForexRefreshOutcome {
  updated: string[]
  skipped: string[]
  errors: Array<{ pair: string; message: string; rateLimited: boolean }>
  rateLimited: boolean
  leaseSkipped?: boolean
  cooldownSkipped?: boolean
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  return msg.includes('rate limit') || msg.includes('429') || msg.includes('credits')
}

export async function getForexRefreshMeta(): Promise<{
  lastAttemptAt: string | null
  lastError: string | null
  rateLimitedUntil: string | null
}> {
  try {
    const doc = await adminDb.collection('env_data_cache').doc(FOREX_META_DOC).get()
    if (!doc.exists) return { lastAttemptAt: null, lastError: null, rateLimitedUntil: null }
    const d = doc.data()!
    return {
      lastAttemptAt: d.last_attempt_at || null,
      lastError: d.last_error || null,
      rateLimitedUntil: d.rate_limited_until || null,
    }
  } catch {
    return { lastAttemptAt: null, lastError: null, rateLimitedUntil: null }
  }
}

async function recordForexMeta(patch: {
  lastAttemptAt: string
  lastError?: string | null
  rateLimitedUntil?: string | null
}) {
  try {
    await adminDb.collection('env_data_cache').doc(FOREX_META_DOC).set(
      {
        last_attempt_at: patch.lastAttemptAt,
        last_error: patch.lastError ?? null,
        rate_limited_until: patch.rateLimitedUntil ?? null,
        fetched_at: patch.lastAttemptAt,
      },
      { merge: true },
    )
  } catch {
    // Non-fatal metadata write failure
  }
}

/**
 * Refresh a single forex pair from Twelve Data with strict validation.
 */
export async function refreshSingleForexPair(
  pair: string,
  options: { includeTimeSeries?: boolean } = {},
): Promise<{ ok: boolean; rateLimited: boolean; error?: string }> {
  if (!process.env.TWELVE_DATA_API_KEY) {
    return { ok: false, rateLimited: false, error: 'TWELVE_DATA_API_KEY not configured' }
  }

  try {
    const quote = await getForexQuote(pair)
    const price = Number(quote.close)
    if (!Number.isFinite(price) || price <= 0) {
      return { ok: false, rateLimited: false, error: 'Invalid quote price from provider' }
    }

    let change24h = Number(quote.change)
    let changePercent24h = Number(quote.percent_change)
    let sparklineData: number[] = []

    if (options.includeTimeSeries !== false) {
      const series = await getForexTimeSeries(pair, '1h', 24)
      const calc = calculate24hChange(series.values)
      change24h = calc.change
      changePercent24h = calc.changePercent
      sparklineData = extractSparklineData(series.values)
    } else {
      const existing = await getForexPairFromCache(pair)
      sparklineData = existing?.sparklineData ?? []
      if (!Number.isFinite(change24h)) change24h = 0
      if (!Number.isFinite(changePercent24h)) changePercent24h = 0
    }

    const providerTs =
      typeof quote.timestamp === 'number' && Number.isFinite(quote.timestamp) && quote.timestamp > 0
        ? new Date(quote.timestamp * 1000).toISOString()
        : undefined

    await updateForexPairCache(pair, {
      currentPrice: price,
      change24h: Number.isFinite(change24h) ? change24h : 0,
      changePercent24h: Number.isFinite(changePercent24h) ? changePercent24h : 0,
      sparklineData,
      provider: 'Twelve Data',
      providerTimestamp: providerTs,
    })

    return { ok: true, rateLimited: false }
  } catch (err) {
    const rateLimited = isRateLimitError(err)
    return {
      ok: false,
      rateLimited,
      error: err instanceof Error ? err.message.slice(0, 140) : 'Unknown Twelve Data error',
    }
  }
}

/**
 * Refresh stale forex pairs under an atomic Firestore lease.
 * Respects Twelve Data free tier (8 req/min, 800 credits/day).
 */
export async function refreshStaleForexPairs(options: {
  maxPairs?: number
  minAgeMinutes?: number
  force?: boolean
  enforceCooldown?: boolean
} = {}): Promise<ForexRefreshOutcome> {
  const maxPairs = Math.min(Math.max(1, options.maxPairs ?? 1), MAJOR_PAIRS.length)
  const minAgeMinutes = options.minAgeMinutes ?? 60
  const nowIso = new Date().toISOString()

  if (!options.force && options.enforceCooldown) {
    const meta = await getForexRefreshMeta()
    if (meta.rateLimitedUntil && Date.parse(meta.rateLimitedUntil) > Date.now()) {
      return {
        updated: [],
        skipped: MAJOR_PAIRS.slice(),
        errors: [],
        rateLimited: true,
        cooldownSkipped: true,
      }
    }
    if (meta.lastAttemptAt) {
      const elapsed = Date.now() - Date.parse(meta.lastAttemptAt)
      if (Number.isFinite(elapsed) && elapsed < MIN_AUTO_COOLDOWN_MS) {
        return {
          updated: [],
          skipped: MAJOR_PAIRS.slice(),
          errors: [],
          rateLimited: false,
          cooldownSkipped: true,
        }
      }
    }
  }

  const lease = await acquireLease(FOREX_LOCK, LOCK_TTL_MS)
  if (!lease.acquired) {
    return {
      updated: [],
      skipped: MAJOR_PAIRS.slice(),
      errors: [],
      rateLimited: false,
      leaseSkipped: true,
    }
  }

  const updated: string[] = []
  const skipped: string[] = []
  const errors: Array<{ pair: string; message: string; rateLimited: boolean }> = []
  let rateLimited = false

  try {
    // Sort pairs oldest-first so the stalest pair always refreshes first
    const pairAges = await Promise.all(
      MAJOR_PAIRS.map(async (pair) => {
        const cached = await getForexPairFromCache(pair)
        const ageMs = cached?.lastUpdated ? Date.now() - Date.parse(cached.lastUpdated) : Infinity
        return { pair, ageMinutes: Number.isFinite(ageMs) ? ageMs / 60_000 : Infinity }
      }),
    )
    pairAges.sort((a, b) => b.ageMinutes - a.ageMinutes)

    for (const item of pairAges) {
      if (updated.length + errors.length >= maxPairs) break
      if (!options.force && item.ageMinutes < minAgeMinutes) {
        skipped.push(item.pair)
        continue
      }

      const res = await refreshSingleForexPair(item.pair, { includeTimeSeries: true })
      if (res.ok) {
        updated.push(item.pair)
      } else {
        errors.push({ pair: item.pair, message: res.error || 'Refresh failed', rateLimited: res.rateLimited })
        if (res.rateLimited) {
          rateLimited = true
          break
        }
      }

      // Free tier pacing: 8 req/min max (each pair uses 2 reqs -> stay well under limit)
      if (updated.length + errors.length < maxPairs && maxPairs > 1) {
        await new Promise((r) => setTimeout(r, 1500))
      }
    }

    await recordForexMeta({
      lastAttemptAt: nowIso,
      lastError: errors[0]?.message ?? null,
      rateLimitedUntil: rateLimited ? new Date(Date.now() + 15 * 60_000).toISOString() : null,
    })

    return { updated, skipped, errors, rateLimited }
  } finally {
    await releaseLease(FOREX_LOCK, lease.token)
  }
}
