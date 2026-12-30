import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { authorizeEventAdmin } from '../src/lib/security/eventAuth.ts'
import {
  validateForexImpacts,
  validateCreateEventBody,
  validatePatchEventBody,
} from '../src/lib/security/eventValidation.ts'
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
  })
})
