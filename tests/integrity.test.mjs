import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  safeEqual,
  isAdminAuthorized,
  isCronAuthorized,
  isCronOrAdminAuthorized,
  isSafePublicUrl,
  canonicalizeUrl,
  isAllowedSourceUrl,
} from '../src/lib/security/auth.ts'

import {
  classifyDataFreshness,
  buildEventDocId,
  deduplicateNewsItems,
  parseRealPublicationDate,
  sanitizeQualitativeForexImpacts,
  matchGroundedSource,
  geocodeFromText,
} from '../src/lib/news/provenance.ts'

import {
  calculate24hChange,
  extractSparklineData,
} from '../src/lib/forex/twelvedata.ts'

function mockReq(headers = {}) {
  return {
    headers: new Headers(headers),
  }
}

describe('Security & Fail-Closed Auth', () => {
  const origAdmin = process.env.ADMIN_SECRET
  const origCron = process.env.CRON_SECRET

  beforeEach(() => {
    process.env.ADMIN_SECRET = 'test-admin-secret-123456'
    process.env.CRON_SECRET = 'test-cron-secret-789012'
  })

  afterEach(() => {
    if (origAdmin === undefined) delete process.env.ADMIN_SECRET
    else process.env.ADMIN_SECRET = origAdmin
    if (origCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = origCron
  })

  test('safeEqual performs exact matching and rejects empties', () => {
    assert.equal(safeEqual('abcdef', 'abcdef'), true)
    assert.equal(safeEqual('abcdef', 'abcdeg'), false)
    assert.equal(safeEqual('abc', 'abcd'), false)
    assert.equal(safeEqual('', ''), false)
    assert.equal(safeEqual(null, 'abc'), false)
  })

  test('admin auth requires exact x-admin-secret and fails closed when unset', () => {
    assert.equal(isAdminAuthorized(mockReq({ 'x-admin-secret': 'test-admin-secret-123456' })), true)
    assert.equal(isAdminAuthorized(mockReq({ 'x-admin-secret': 'wrong' })), false)
    assert.equal(isAdminAuthorized(mockReq({})), false)

    delete process.env.ADMIN_SECRET
    assert.equal(isAdminAuthorized(mockReq({ 'x-admin-secret': 'test-admin-secret-123456' })), false)
    process.env.ADMIN_SECRET = 'short'
    assert.equal(isAdminAuthorized(mockReq({ 'x-admin-secret': 'short' })), false)
  })

  test('cron auth accepts Vercel Bearer token and x-cron-secret, fails closed when unset', () => {
    assert.equal(isCronAuthorized(mockReq({ authorization: 'Bearer test-cron-secret-789012' })), true)
    assert.equal(isCronAuthorized(mockReq({ 'x-cron-secret': 'test-cron-secret-789012' })), true)
    assert.equal(isCronAuthorized(mockReq({ authorization: 'Bearer wrong' })), false)
    assert.equal(isCronOrAdminAuthorized(mockReq({ 'x-admin-secret': 'test-admin-secret-123456' })), true)
    assert.equal(isCronOrAdminAuthorized(mockReq({})), false)

    delete process.env.CRON_SECRET
    assert.equal(isCronAuthorized(mockReq({ authorization: 'Bearer anything' })), false)
  })

  test('SSRF guard blocks loopback, private, link-local, metadata, and non-http URLs', () => {
    assert.equal(isSafePublicUrl('https://www.aljazeera.com/xml/rss/all.xml'), true)
    assert.equal(isSafePublicUrl('http://feeds.bbci.co.uk/news/world/rss.xml'), true)
    assert.equal(isSafePublicUrl('http://localhost:3000/api/secret'), false)
    assert.equal(isSafePublicUrl('http://127.0.0.1/admin'), false)
    assert.equal(isSafePublicUrl('http://169.254.169.254/latest/meta-data/'), false)
    assert.equal(isSafePublicUrl('http://10.0.0.1/internal'), false)
    assert.equal(isSafePublicUrl('http://192.168.1.5/router'), false)
    assert.equal(isSafePublicUrl('http://[::1]/'), false)
    assert.equal(isSafePublicUrl('file:///etc/passwd'), false)
    assert.equal(isSafePublicUrl('javascript:alert(1)'), false)
    assert.equal(isSafePublicUrl('https://user:pass@example.com/feed.xml'), false)
    assert.equal(isAllowedSourceUrl('javascript:alert(1)'), false)
    assert.equal(isAllowedSourceUrl('https://example.com/story'), true)
  })

  test('canonicalizeUrl strips tracking params, fragments, and trailing slashes', () => {
    const a = canonicalizeUrl('https://example.com/news/story/?utm_source=x&fbclid=123#top')
    const b = canonicalizeUrl('https://example.com/news/story')
    assert.equal(a, b)
  })
})

describe('Data Provenance & Grounding', () => {
  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0)

  test('parseRealPublicationDate rejects missing, malformed, ancient, and future dates', () => {
    assert.equal(parseRealPublicationDate(null, nowMs), null)
    assert.equal(parseRealPublicationDate('', nowMs), null)
    assert.equal(parseRealPublicationDate('not-a-date', nowMs), null)
    assert.equal(parseRealPublicationDate('2010-01-01T00:00:00Z', nowMs), null)
    assert.equal(parseRealPublicationDate('2026-12-30T15:00:00Z', nowMs), null) // +3h future
    assert.equal(parseRealPublicationDate('2026-12-30T10:30:00Z', nowMs), '2026-12-30T10:30:00.000Z')
  })

  test('matchGroundedSource validates sourceIndex and strips fabricated movePercent', () => {
    const sources = [
      {
        title: 'European Central Bank holds interest rates steady in Frankfurt',
        link: 'https://www.ecb.europa.eu/press/pr/date/2026/html/pr.en.html?utm_source=rss',
        pubDate: '2026-12-30T10:00:00Z',
        publisher: 'ECB',
        contentSnippet: 'The Governing Council decided to keep key ECB interest rates unchanged.',
      },
    ]

    // Out-of-bounds index must be rejected
    assert.equal(matchGroundedSource({ sourceIndex: 2, summary: 'fake' }, sources, '2026-12-30T12:00:00Z'), null)
    assert.equal(matchGroundedSource({ sourceIndex: 0, summary: 'fake' }, sources, '2026-12-30T12:00:00Z'), null)

    const valid = matchGroundedSource(
      {
        sourceIndex: 1,
        country: 'Eurozone',
        impactLevel: 'High',
        category: 'Central Bank',
        summary: 'ECB held key rates unchanged citing balanced inflation outlook.',
        sentiment: 'Neutral',
        forexImpacts: [
          {
            pair: 'EUR/USD',
            direction: 1,
            magnitude: 'Medium',
            movePercent: '+1.8%', // fabricated — MUST be stripped!
            reasoning: 'Higher-for-longer stance may support euro sentiment.',
          },
        ],
      },
      sources,
      '2026-12-30T12:00:00Z',
    )

    assert.ok(valid)
    assert.equal(valid.provenance, 'source-ai')
    assert.equal(valid.publisher, 'ECB')
    assert.equal(valid.publishedAt, '2026-12-30T10:00:00.000Z')
    assert.equal(valid.ingestedAt, '2026-12-30T12:00:00Z')
    assert.equal(valid.sourceUrl, 'https://www.ecb.europa.eu/press/pr/date/2026/html/pr.en.html')
    assert.equal(valid.forexImpacts.length, 1)
    assert.equal(valid.forexImpacts[0].movePercent, undefined)
    assert.equal(valid.forexImpacts[0].analysisType, 'qualitative-unverified')
  })

  test('sanitizeQualitativeForexImpacts rejects malformed pairs and strips percentages', () => {
    const out = sanitizeQualitativeForexImpacts([
      { pair: 'INVALID', direction: 1, magnitude: 'Large', reasoning: 'bad pair' },
      { pair: 'USD/JPY', direction: 2, magnitude: 'Large', reasoning: 'bad dir' },
      { pair: 'usd/jpy', direction: -1, magnitude: 'Large', movePercent: '-2.5%', reasoning: 'Safe-haven bid' },
    ])
    assert.equal(out.length, 1)
    assert.equal(out[0].pair, 'USD/JPY')
    assert.equal(out[0].direction, -1)
    assert.equal(out[0].movePercent, undefined)
  })

  test('buildEventDocId is deterministic across tracking params', () => {
    assert.equal(
      buildEventDocId('https://example.com/article?utm_source=rss'),
      buildEventDocId('https://example.com/article'),
    )
  })

  test('geocodeFromText respects word boundaries (iran must not match ukraine)', () => {
    const geo = geocodeFromText('Latest diplomatic talks in Ukraine conclude')
    assert.equal(geo?.name, 'Ukraine')
  })
})

describe('Deduplication', () => {
  test('deduplicates by canonical URL, GUID, and near-duplicate headlines', () => {
    const items = [
      { title: 'Federal Reserve holds benchmark interest rates unchanged at meeting', link: 'https://a.com/fed?utm_source=1', pubDate: '2026-12-30T10:00:00Z', publisher: 'A', guid: 'g1' },
      { title: 'Duplicate URL item', link: 'https://a.com/fed', pubDate: '2026-12-30T10:01:00Z', publisher: 'A', guid: 'g2' },
      { title: 'Duplicate GUID item', link: 'https://b.com/other', pubDate: '2026-12-30T10:02:00Z', publisher: 'B', guid: 'g1' },
      { title: 'Federal Reserve holds benchmark interest rates unchanged after meeting', link: 'https://c.com/fed-story', pubDate: '2026-12-30T10:03:00Z', publisher: 'C', guid: 'g3' },
      { title: 'Japan industrial output rises unexpectedly in November report', link: 'https://d.com/jp', pubDate: '2026-12-30T10:04:00Z', publisher: 'D', guid: 'g4' },
    ]
    const deduped = deduplicateNewsItems(items)
    assert.equal(deduped.length, 2)
    assert.equal(deduped[0].publisher, 'A')
    assert.equal(deduped[1].publisher, 'D')
  })
})

describe('Freshness Classification & Forex Edge Cases', () => {
  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0)

  test('classifies live, delayed, stale, expired (6.5 months old), and unavailable accurately', () => {
    assert.equal(classifyDataFreshness('2026-12-30T11:55:00Z', undefined, nowMs).status, 'live')
    assert.equal(classifyDataFreshness('2026-12-30T10:30:00Z', undefined, nowMs).status, 'delayed')
    assert.equal(classifyDataFreshness('2026-12-30T06:00:00Z', undefined, nowMs).status, 'stale')
    assert.equal(classifyDataFreshness('2026-06-14T07:15:16.464Z', undefined, nowMs).status, 'expired')
    assert.equal(classifyDataFreshness(null, undefined, nowMs).status, 'unavailable')
    assert.equal(classifyDataFreshness('bad-date', undefined, nowMs).status, 'unavailable')
  })

  test('calculate24hChange and extractSparklineData handle invalid/empty inputs gracefully', () => {
    assert.deepEqual(calculate24hChange([]), { change: 0, changePercent: 0 })
    assert.deepEqual(calculate24hChange([{ datetime: 't', open: '1', high: '1', low: '1', close: '1.1' }]), {
      change: 0,
      changePercent: 0,
    })
    const spark = extractSparklineData([
      { datetime: '2', open: '1', high: '1', low: '1', close: '1.2' },
      { datetime: '1', open: '1', high: '1', low: '1', close: 'NaN' },
      { datetime: '0', open: '1', high: '1', low: '1', close: '1.0' },
    ])
    assert.deepEqual(spark, [1.0, 1.2])
  })
})
