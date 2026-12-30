import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { authorizeEventAdmin } from '../src/lib/security/eventAuth.ts'
import {
  validateForexImpacts,
  validateCreateEventBody,
  validatePatchEventBody,
  sanitizePublicEvent,
} from '../src/lib/security/eventValidation.ts'
import { resolveForexFreshness } from '../src/lib/forex/freshness.ts'
import { classifyDataFreshness } from '../src/lib/news/provenance.ts'

function req(headers = {}) {
  return { headers: new Headers(headers) }
}

describe('Event API Administrator Authorization', () => {
  test('returns 401 when credentials are missing', async () => {
    const res = await authorizeEventAdmin(req(), {
      isSecretAdmin: () => false,
      verifyIdToken: async () => ({ uid: 'u1' }),
    })
    assert.equal(res.ok, false)
    assert.equal(res.status, 401)
  })

  test('returns 401 when Bearer token is invalid/expired', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer bad-token' }), {
      isSecretAdmin: () => false,
      verifyIdToken: async () => { throw new Error('Token expired') },
    })
    assert.equal(res.ok, false)
    assert.equal(res.status, 401)
  })

  test('returns 403 for authenticated non-admin Firebase user', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer valid-user-token' }), {
      isSecretAdmin: () => false,
      adminEmailsEnv: 'admin@example.com',
      verifyIdToken: async () => ({
        uid: 'user-123',
        email: 'regular@example.com',
        email_verified: true,
      }),
    })
    assert.equal(res.ok, false)
    assert.equal(res.status, 403)
  })

  test('returns 403 when allowlisted email is NOT email_verified', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer unverified-token' }), {
      isSecretAdmin: () => false,
      adminEmailsEnv: 'admin@example.com',
      verifyIdToken: async () => ({
        uid: 'user-456',
        email: 'admin@example.com',
        email_verified: false,
      }),
    })
    assert.equal(res.ok, false)
    assert.equal(res.status, 403)
  })

  test('allows verified Firebase admin custom claim (admin: true)', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer admin-token' }), {
      isSecretAdmin: () => false,
      verifyIdToken: async () => ({
        uid: 'admin-1',
        email: 'owner@example.com',
        admin: true,
      }),
    })
    assert.equal(res.ok, true)
    assert.equal(res.actor.uid, 'admin-1')
    assert.equal(res.actor.role, 'custom-claim')
  })

  test('allows verified Firebase user with role === admin', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer role-admin' }), {
      isSecretAdmin: () => false,
      verifyIdToken: async () => ({
        uid: 'admin-2',
        email: 'ops@example.com',
        role: 'admin',
      }),
    })
    assert.equal(res.ok, true)
    assert.equal(res.actor.role, 'custom-claim')
  })

  test('allows email_verified user in ADMIN_EMAILS allowlist', async () => {
    const res = await authorizeEventAdmin(req({ authorization: 'Bearer allow-token' }), {
      isSecretAdmin: () => false,
      adminEmailsEnv: 'other@example.com, Admin@Example.com',
      verifyIdToken: async () => ({
        uid: 'admin-3',
        email: 'admin@example.com',
        email_verified: true,
      }),
    })
    assert.equal(res.ok, true)
    assert.equal(res.actor.role, 'allowlist')
  })

  test('fails closed when optional ADMIN_EMAILS and ADMIN_SECRET are both absent', async () => {
    const origSecret = process.env.ADMIN_SECRET
    const origEmails = process.env.ADMIN_EMAILS
    delete process.env.ADMIN_SECRET
    delete process.env.ADMIN_EMAILS
    try {
      const noCreds = await authorizeEventAdmin(req(), {
        verifyIdToken: async () => ({ uid: 'u1', email: 'someone@example.com', email_verified: true }),
      })
      assert.equal(noCreds.ok, false)
      assert.equal(noCreds.status, 401)

      const regularUser = await authorizeEventAdmin(req({ authorization: 'Bearer valid' }), {
        verifyIdToken: async () => ({ uid: 'u1', email: 'someone@example.com', email_verified: true }),
      })
      assert.equal(regularUser.ok, false)
      assert.equal(regularUser.status, 403)
    } finally {
      if (origSecret !== undefined) process.env.ADMIN_SECRET = origSecret
      if (origEmails !== undefined) process.env.ADMIN_EMAILS = origEmails
    }
  })

  test('allows timing-safe x-admin-secret bypass for server ops', async () => {
    const res = await authorizeEventAdmin(req({ 'x-admin-secret': 'ok' }), {
      isSecretAdmin: () => true,
    })
    assert.equal(res.ok, true)
    assert.equal(res.actor.role, 'admin-secret')
    assert.equal(res.actor.uid, 'system:admin-secret')
  })
})

describe('Event Payload & Nested Forex Validation', () => {
  test('validateForexImpacts rejects fabricated movePercent and invalid nested fields', () => {
    assert.equal(
      validateForexImpacts([
        { pair: 'EUR/USD', direction: 1, magnitude: 'Medium', movePercent: '+0.8%', reasoning: 'test' },
      ]).ok,
      false,
    )
    assert.equal(
      validateForexImpacts([{ pair: 'BAD', direction: 1, magnitude: 'Medium', reasoning: 'test' }]).ok,
      false,
    )
    assert.equal(
      validateForexImpacts([{ pair: 'EUR/USD', direction: 0, magnitude: 'Medium', reasoning: 'test' }]).ok,
      false,
    )
    assert.equal(
      validateForexImpacts([{ pair: 'EUR/USD', direction: 1, magnitude: 'Huge', reasoning: 'test' }]).ok,
      false,
    )
    assert.equal(
      validateForexImpacts([{ pair: 'EUR/USD', direction: 1, magnitude: 'Small', reasoning: '' }]).ok,
      false,
    )
    assert.equal(validateForexImpacts('not-an-array').ok, false)

    const valid = validateForexImpacts([
      { pair: 'eur/usd', direction: -1, magnitude: 'Medium', reasoning: 'Qualitative risk-off bias' },
    ])
    assert.equal(valid.ok, true)
    assert.equal(valid.data[0].pair, 'EUR/USD')
    assert.equal(valid.data[0].analysisType, 'qualitative-unverified')
  })

  test('validateCreateEventBody rejects javascript URLs and invalid coordinates', () => {
    const badUrl = validateCreateEventBody({
      headline: 'Test event',
      country: 'France',
      lat: 48.8,
      lon: 2.3,
      impactLevel: 'High',
      category: 'Macro',
      summary: 'Summary text',
      sentiment: 'Mixed',
      sourceUrl: 'javascript:alert(1)',
    })
    assert.equal(badUrl.ok, false)

    const badCoord = validateCreateEventBody({
      headline: 'Test event',
      country: 'France',
      lat: 120,
      lon: 2.3,
      impactLevel: 'High',
      category: 'Macro',
      summary: 'Summary text',
      sentiment: 'Mixed',
    })
    assert.equal(badCoord.ok, false)
  })

  test('validatePatchEventBody refuses immutable provenance and timestamp mutations', () => {
    const immutableOnly = validatePatchEventBody({
      published_at: '2026-12-30T00:00:00Z',
      source_url: 'https://spoofed.example.com',
      publisher: 'Spoofed',
      provenance: 'source-rss',
      created_by: 'rss-direct',
    })
    assert.equal(immutableOnly.ok, false)

    const mixed = validatePatchEventBody({
      headline: 'Updated editorial headline',
      published_at: '2099-01-01T00:00:00Z', // MUST be ignored
      source_url: 'https://spoofed.example.com', // MUST be ignored
    })
    assert.equal(mixed.ok, true)
    assert.equal(mixed.data.headline, 'Updated editorial headline')
    assert.equal('published_at' in mixed.data, false)
    assert.equal('source_url' in mixed.data, false)
    assert.equal('provenance' in mixed.data, false)
    assert.equal('created_by' in mixed.data, false)
  })

  test('sanitizePublicEvent strips all private administrator metadata fields', () => {
    const out = sanitizePublicEvent('evt-1', {
      headline: 'Public headline',
      country: 'France',
      lat: 48.85,
      lon: 2.35,
      impact_level: 'Medium',
      category: 'Macro',
      summary: 'Summary',
      sentiment: 'Neutral',
      published_at: '2026-12-30T10:00:00Z',
      expires_at: '2027-01-01T10:00:00Z',
      created_by: 'manual',
      provenance: 'manual',
      actor_uid: 'secret-uid',
      actor_email: 'private-admin@example.com',
      actor_role: 'allowlist',
      updated_by_uid: 'secret-uid-2',
      updated_by_email: 'private-editor@example.com',
      updated_by_role: 'custom-claim',
      audit_at: '2026-12-30T11:00:00Z',
    })

    for (const key of [
      'actor_uid',
      'actor_email',
      'actor_role',
      'updated_by_uid',
      'updated_by_email',
      'updated_by_role',
      'audit_at',
    ]) {
      assert.equal(key in out, false, `public response leaked ${key}`)
    }
    assert.equal(out.headline, 'Public headline')
    assert.equal(out.provenance, 'manual')
  })
})

describe('Forex Quote Observation vs Cache Retrieval Freshness', () => {
  test('17-hour-old Twelve Data providerTimestamp fetched 0m ago is STALE, never LIVE', () => {
    const fetchedAtMs = Date.parse('2026-12-30T13:22:49.220Z')
    const providerObservedIso = '2026-12-29T20:00:00.000Z'
    const cacheFresh = classifyDataFreshness('2026-12-30T13:22:49.220Z', undefined, fetchedAtMs)
    const quoteFresh = classifyDataFreshness(providerObservedIso, undefined, fetchedAtMs)

    assert.equal(cacheFresh.status, 'live')
    assert.equal(quoteFresh.status, 'stale') // NEVER labeled live!
    assert.ok(quoteFresh.ageMinutes > 1000)

    const resolved = resolveForexFreshness(providerObservedIso, '2026-12-30T13:22:49.220Z', fetchedAtMs)
    assert.equal(resolved.status, 'stale')
    assert.equal(resolved.observationKnown, true)
  })

  test('missing or invalid providerTimestamp fetched 0m ago NEVER produces LIVE or DELAYED', () => {
    const nowMs = Date.parse('2026-12-30T14:00:00.000Z')
    const justFetched = '2026-12-30T13:59:30.000Z'

    const missing = resolveForexFreshness(undefined, justFetched, nowMs)
    assert.equal(missing.status, 'stale')
    assert.equal(missing.observationKnown, false)
    assert.equal(missing.quoteAgeMinutes, null)

    const invalid = resolveForexFreshness('not-a-timestamp', justFetched, nowMs)
    assert.equal(invalid.status, 'stale')
    assert.equal(invalid.observationKnown, false)

    const expired = resolveForexFreshness(undefined, '2026-06-14T07:18:14.084Z', nowMs)
    assert.equal(expired.status, 'expired')
    assert.equal(expired.observationKnown, false)

    const unavailable = resolveForexFreshness(null, null, nowMs)
    assert.equal(unavailable.status, 'unavailable')

    const genuinelyLive = resolveForexFreshness('2026-12-30T13:58:00.000Z', justFetched, nowMs)
    assert.equal(genuinelyLive.status, 'live')
    assert.equal(genuinelyLive.observationKnown, true)
  })
})
