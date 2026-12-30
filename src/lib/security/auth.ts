import { timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'

/**
 * Constant-time string comparison. Returns false if either value is empty.
 */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

/**
 * Extract bearer token from Authorization header, if present.
 */
export function getBearerToken(request: NextRequest | Request): string | null {
  const auth = request.headers.get('authorization')
  if (!auth || !auth.toLowerCase().startsWith('bearer ')) return null
  const token = auth.slice(7).trim()
  return token.length > 0 ? token : null
}

/**
 * Fail-closed admin check via x-admin-secret header.
 */
export function isAdminAuthorized(request: NextRequest | Request): boolean {
  const expected = process.env.ADMIN_SECRET
  if (!expected || expected.length < 8) return false
  const provided = request.headers.get('x-admin-secret')
  return safeEqual(provided, expected)
}

/**
 * Fail-closed cron check.
 * Supports both Vercel Cron (`Authorization: Bearer <CRON_SECRET>`)
 * and custom `x-cron-secret` header.
 */
export function isCronAuthorized(request: NextRequest | Request): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected || expected.length < 8) return false
  const headerSecret = request.headers.get('x-cron-secret')
  const bearer = getBearerToken(request)
  return safeEqual(headerSecret, expected) || safeEqual(bearer, expected)
}

/**
 * Fail-closed check accepting either valid CRON_SECRET or ADMIN_SECRET.
 */
export function isCronOrAdminAuthorized(request: NextRequest | Request): boolean {
  return isCronAuthorized(request) || isAdminAuthorized(request)
}

/**
 * Returns true if the hostname resolves syntactically to a private, loopback,
 * link-local, or cloud-metadata address that must never be fetched server-side.
 */
function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    h === 'localhost' ||
    h === 'localhost.localdomain' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === 'metadata.goog'
  ) {
    return true
  }

  // IPv4 literal check
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true // link-local / AWS/GCP metadata
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  }

  // IPv6 private/link-local/mapped-IPv4 prefixes
  if (h.includes(':')) {
    if (
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('fe80') ||
      h.startsWith('::ffff:127.') ||
      h.startsWith('::ffff:10.') ||
      h.startsWith('::ffff:169.254.') ||
      h.startsWith('::ffff:192.168.')
    ) {
      return true
    }
  }

  return false
}

/**
 * SSRF-safe URL validator for server-side fetches (e.g., RSS feed URLs).
 */
export function isSafePublicUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!parsed.hostname || parsed.username || parsed.password) return false
    if (isPrivateOrLocalHost(parsed.hostname)) return false
    return true
  } catch {
    return false
  }
}

/**
 * Validates that a client-displayed source link uses http or https.
 */
export function isAllowedSourceUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const parsed = new URL(rawUrl.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Canonicalize a URL for deduplication (strip fragments and tracking query params).
 */
export function canonicalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim())
    u.hash = ''
    const trackingParams = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src', 'ocid',
    ]
    for (const key of trackingParams) {
      u.searchParams.delete(key)
    }
    u.searchParams.sort()
    // Normalize trailing slash (keep root slash)
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1)
    }
    return u.toString()
  } catch {
    return rawUrl.trim()
  }
}
