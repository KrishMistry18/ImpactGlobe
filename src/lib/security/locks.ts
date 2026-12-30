import { randomUUID } from 'node:crypto'
import { adminDb } from '@/lib/firebase/admin'
import { isRateLimited, type RateLimitConfig } from '@/lib/utils/ratelimit'

export interface LeaseResult {
  acquired: boolean
  token: string | null
  expiresAt: string | null
}

/**
 * Atomic Firestore-backed distributed lease for serverless single-flight work.
 * Ensures concurrent invocations do not duplicate external API calls.
 */
export async function acquireLease(name: string, ttlMs: number): Promise<LeaseResult> {
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  const token = randomUUID()
  const nowMs = Date.now()
  const expiresAtIso = new Date(nowMs + ttlMs).toISOString()
  const ref = adminDb.collection('system_locks').doc(safeName)

  try {
    const acquired = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (snap.exists) {
        const data = snap.data()
        const existingExpiresMs = data?.expires_at ? Date.parse(data.expires_at) : 0
        if (Number.isFinite(existingExpiresMs) && existingExpiresMs > nowMs) {
          return false
        }
      }
      tx.set(ref, {
        token,
        acquired_at: new Date(nowMs).toISOString(),
        expires_at: expiresAtIso,
      })
      return true
    })

    return {
      acquired,
      token: acquired ? token : null,
      expiresAt: acquired ? expiresAtIso : null,
    }
  } catch (error) {
    console.warn(`[Lease] Transaction failed for ${safeName}:`, error instanceof Error ? error.message : 'unknown')
    return { acquired: false, token: null, expiresAt: null }
  }
}

/**
 * Release a lease only if we still own it.
 */
export async function releaseLease(name: string, token: string | null): Promise<void> {
  if (!token) return
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  const ref = adminDb.collection('system_locks').doc(safeName)

  try {
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return
      if (snap.data()?.token === token) {
        tx.delete(ref)
      }
    })
  } catch {
    // Lease will naturally expire at expires_at
  }
}

/**
 * Durable Firestore fixed-window rate limiter for serverless routes.
 * Falls back to in-memory limiter if Firestore transaction fails.
 */
export async function isDurableRateLimited(
  identifier: string,
  config: RateLimitConfig,
): Promise<boolean> {
  const safeId = identifier.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 120)
  const nowMs = Date.now()
  const ref = adminDb.collection('rate_limits').doc(safeId)

  try {
    return await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const data = snap.exists ? snap.data() : null
      const resetAtMs = data?.reset_at_ms ? Number(data.reset_at_ms) : 0

      if (!data || !Number.isFinite(resetAtMs) || resetAtMs <= nowMs) {
        tx.set(ref, {
          count: 1,
          reset_at_ms: nowMs + config.windowMs,
          updated_at: new Date(nowMs).toISOString(),
        })
        return false
      }

      const currentCount = Number(data.count) || 0
      if (currentCount >= config.maxRequests) {
        return true
      }

      tx.update(ref, {
        count: currentCount + 1,
        updated_at: new Date(nowMs).toISOString(),
      })
      return false
    })
  } catch {
    return isRateLimited(safeId, config)
  }
}
