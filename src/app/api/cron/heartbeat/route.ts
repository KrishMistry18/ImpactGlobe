import { NextRequest, NextResponse } from 'next/server'
import { isCronOrAdminAuthorized } from '@/lib/security/auth'
import { runGroundedRssIngest } from '@/lib/news/ingest'
import { refreshStaleForexPairs } from '@/lib/forex/refresh'
import { adminDb } from '@/lib/firebase/admin'
import { getRecentEarthquakes } from '@/lib/env/usgs'
import { getWildfires, getStorms } from '@/lib/env/eonet'

export const maxDuration = 60

/**
 * GET /api/cron/heartbeat
 * Scheduled daily Vercel Hobby cron entrypoint (`0 0 * * *`).
 *
 * Security:
 * - Fail-closed: accepts `Authorization: Bearer <CRON_SECRET>`, `x-cron-secret`, or `x-admin-secret`.
 * - Calls internal modules directly (NO self-HTTP fetches forwarding secrets).
 * - Awaits all jobs cleanly before returning so Vercel does not kill work mid-flight.
 */
export async function GET(request: NextRequest) {
  if (!isCronOrAdminAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = new Date().toISOString()

  const [rssRes, forexRes, quakesRes, firesRes, stormsRes] = await Promise.allSettled([
    runGroundedRssIngest({ minGapMs: 30 * 60_000 }),
    refreshStaleForexPairs({ maxPairs: 5, minAgeMinutes: 60, enforceCooldown: false }),
    (async () => {
      const earthquakes = await getRecentEarthquakes()
      const now = new Date()
      await adminDb.collection('env_data_cache').doc('earthquakes').set(
        {
          data: { type: 'earthquakes', updatedAt: now.toISOString(), earthquakes },
          fetched_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 300_000).toISOString(),
        },
        { merge: true },
      )
      return earthquakes.length
    })(),
    (async () => {
      const wildfires = await getWildfires()
      const now = new Date()
      await adminDb.collection('env_data_cache').doc('wildfires').set(
        {
          data: { type: 'wildfires', updatedAt: now.toISOString(), wildfires },
          fetched_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 900_000).toISOString(),
        },
        { merge: true },
      )
      return wildfires.length
    })(),
    (async () => {
      const storms = await getStorms()
      const now = new Date()
      await adminDb.collection('env_data_cache').doc('storms').set(
        {
          data: { type: 'storms', updatedAt: now.toISOString(), storms },
          fetched_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 900_000).toISOString(),
        },
        { merge: true },
      )
      return storms.length
    })(),
  ])

  const summary = {
    ok: true,
    startedAt,
    completedAt: new Date().toISOString(),
    jobs: {
      rssIngest:
        rssRes.status === 'fulfilled'
          ? { ok: rssRes.value.success, mode: rssRes.value.mode, created: rssRes.value.created, skipped: rssRes.value.skipped }
          : { ok: false, error: 'ingest failed' },
      forexRefresh:
        forexRes.status === 'fulfilled'
          ? { ok: forexRes.value.errors.length === 0, updated: forexRes.value.updated.length, rateLimited: forexRes.value.rateLimited }
          : { ok: false, error: 'forex refresh failed' },
      earthquakes:
        quakesRes.status === 'fulfilled'
          ? { ok: true, count: quakesRes.value }
          : { ok: false, error: 'earthquakes failed' },
      wildfires:
        firesRes.status === 'fulfilled'
          ? { ok: true, count: firesRes.value }
          : { ok: false, error: 'wildfires failed' },
      storms:
        stormsRes.status === 'fulfilled'
          ? { ok: true, count: stormsRes.value }
          : { ok: false, error: 'storms failed' },
    },
  }

  return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } })
}
