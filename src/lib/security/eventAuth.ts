import type { NextRequest } from 'next/server'
import { getBearerToken, isAdminAuthorized } from './auth.ts'

export interface DecodedTokenLike {
  uid: string
  email?: string
  email_verified?: boolean
  admin?: boolean
  role?: string
  [key: string]: unknown
}

export interface AdminActor {
  uid: string
  email: string | null
  role: 'admin-secret' | 'custom-claim' | 'allowlist'
}

export type EventAuthResult =
  | { ok: true; actor: AdminActor }
  | { ok: false; status: 401 | 403; error: string }

export interface EventAuthDeps {
  verifyIdToken?: (token: string) => Promise<DecodedTokenLike>
  adminEmailsEnv?: string
  isSecretAdmin?: (request: NextRequest | Request) => boolean
}

function parseAdminEmailAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes('@')),
  )
}

/**
 * Centralized server-side administrator authorization for event mutations
 * (POST /api/events, PATCH/DELETE /api/events/[id]).
 *
 * Returns:
 *   - 401 when credentials are missing or invalid
 *   - 403 when authenticated Firebase user lacks admin privileges
 *   - { ok: true, actor } when authorized via:
 *       1) valid `x-admin-secret` matching ADMIN_SECRET (timing-safe, fail-closed)
 *       2) verified Firebase ID token with custom claim `admin: true` or `role: "admin"`
 *       3) verified Firebase ID token with `email_verified: true` in `ADMIN_EMAILS`
 */
export async function authorizeEventAdmin(
  request: NextRequest | Request,
  deps: EventAuthDeps = {},
): Promise<EventAuthResult> {
  const secretCheck = deps.isSecretAdmin ?? isAdminAuthorized
  if (secretCheck(request)) {
    return {
      ok: true,
      actor: { uid: 'system:admin-secret', email: null, role: 'admin-secret' },
    }
  }

  const token = getBearerToken(request)
  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized: missing credentials' }
  }

  let verifyFn = deps.verifyIdToken
  if (!verifyFn) {
    const { adminAuth } = await import('@/lib/firebase/admin')
    verifyFn = (t: string) => adminAuth.verifyIdToken(t) as Promise<DecodedTokenLike>
  }

  let decoded: DecodedTokenLike
  try {
    decoded = await verifyFn(token)
  } catch {
    return { ok: false, status: 401, error: 'Unauthorized: invalid credentials' }
  }

  if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid) {
    return { ok: false, status: 401, error: 'Unauthorized: invalid token payload' }
  }

  if (decoded.admin === true || decoded.role === 'admin') {
    return {
      ok: true,
      actor: {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        role: 'custom-claim',
      },
    }
  }

  const allowlist = parseAdminEmailAllowlist(
    deps.adminEmailsEnv !== undefined ? deps.adminEmailsEnv : process.env.ADMIN_EMAILS,
  )
  const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : ''
  if (email && decoded.email_verified === true && allowlist.has(email)) {
    return {
      ok: true,
      actor: {
        uid: decoded.uid,
        email,
        role: 'allowlist',
      },
    }
  }

  return {
    ok: false,
    status: 403,
    error: 'Forbidden: administrator privileges required',
  }
}
