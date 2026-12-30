import type { EventCategory, ForexImpact, ImpactLevel } from '../../store/types.ts'
import { isAllowedSourceUrl } from './auth.ts'

export const ALLOWED_CATEGORIES = new Set<EventCategory>([
  'Geopolitical', 'Central Bank', 'Macro', 'Political',
  'Crisis', 'Sanctions', 'Earnings', 'Natural Disaster',
])

export const ALLOWED_IMPACT_LEVELS = new Set<ImpactLevel>([
  'Critical', 'High', 'Medium', 'Low',
])

const ALLOWED_MAGNITUDES = new Set(['Large', 'Medium', 'Small'])
const ALLOWED_ANALYSIS_TYPES = new Set(['qualitative-unverified', 'observed', 'demo'])
const PAIR_REGEX = /^[A-Z]{3}\/[A-Z]{3}$/

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string }

/**
 * Strictly validate nested `forexImpacts` items.
 * Rejects fabricated `movePercent` values and malformed nested attributes.
 */
export function validateForexImpacts(raw: unknown): ValidationResult<ForexImpact[]> {
  if (raw === undefined) return { ok: true, data: [] }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'forexImpacts must be an array' }
  }
  if (raw.length > 5) {
    return { ok: false, error: 'forexImpacts may contain at most 5 items' }
  }

  const out: ForexImpact[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `forexImpacts[${i}] must be an object` }
    }
    const rec = item as Record<string, unknown>

    if ('movePercent' in rec && rec.movePercent !== undefined && rec.movePercent !== null) {
      return {
        ok: false,
        error: `forexImpacts[${i}].movePercent is not allowed (qualitative analysis only)`,
      }
    }

    const pair = typeof rec.pair === 'string' ? rec.pair.trim().toUpperCase() : ''
    if (!PAIR_REGEX.test(pair)) {
      return { ok: false, error: `forexImpacts[${i}].pair must match AAA/BBB format` }
    }

    if (rec.direction !== 1 && rec.direction !== -1) {
      return { ok: false, error: `forexImpacts[${i}].direction must be 1 or -1` }
    }

    if (typeof rec.magnitude !== 'string' || !ALLOWED_MAGNITUDES.has(rec.magnitude)) {
      return { ok: false, error: `forexImpacts[${i}].magnitude must be Large, Medium, or Small` }
    }

    const reasoning = typeof rec.reasoning === 'string' ? rec.reasoning.trim() : ''
    if (!reasoning || reasoning.length > 220) {
      return { ok: false, error: `forexImpacts[${i}].reasoning must be 1-220 characters` }
    }

    const analysisType =
      rec.analysisType === undefined
        ? 'qualitative-unverified'
        : typeof rec.analysisType === 'string' && ALLOWED_ANALYSIS_TYPES.has(rec.analysisType)
          ? (rec.analysisType as ForexImpact['analysisType'])
          : null
    if (!analysisType) {
      return { ok: false, error: `forexImpacts[${i}].analysisType is invalid` }
    }

    out.push({
      pair,
      direction: rec.direction,
      magnitude: rec.magnitude as ForexImpact['magnitude'],
      reasoning,
      analysisType,
    })
  }

  return { ok: true, data: out }
}

export interface ValidatedCreateEvent {
  headline: string
  country: string
  lat: number
  lon: number
  impactLevel: ImpactLevel
  category: EventCategory
  summary: string
  sentiment: string
  forexImpacts: ForexImpact[]
  isMarketMoving: boolean
  sourceUrl: string | null
  publisher: string | null
}

/**
 * Validate POST /api/events body.
 * Server always owns `provenance`, `created_by`, `published_at`, `ingested_at`.
 */
export function validateCreateEventBody(raw: unknown): ValidationResult<ValidatedCreateEvent> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request body' }
  }
  const body = raw as Record<string, unknown>

  const headline = typeof body.headline === 'string' ? body.headline.trim() : ''
  if (!headline || headline.length > 200) {
    return { ok: false, error: 'headline must be 1-200 characters' }
  }

  const country = typeof body.country === 'string' ? body.country.trim() : ''
  if (!country || country.length > 100) {
    return { ok: false, error: 'country must be 1-100 characters' }
  }

  const lat = Number(body.lat)
  const lon = Number(body.lon)
  if (
    body.lat === undefined ||
    body.lon === undefined ||
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180
  ) {
    return { ok: false, error: 'lat (-90..90) and lon (-180..180) must be finite numbers' }
  }

  if (typeof body.impactLevel !== 'string' || !ALLOWED_IMPACT_LEVELS.has(body.impactLevel as ImpactLevel)) {
    return { ok: false, error: 'Invalid impactLevel' }
  }

  if (typeof body.category !== 'string' || !ALLOWED_CATEGORIES.has(body.category as EventCategory)) {
    return { ok: false, error: 'Invalid category' }
  }

  const summary = typeof body.summary === 'string' ? body.summary.trim() : ''
  if (!summary || summary.length > 1000) {
    return { ok: false, error: 'summary must be 1-1000 characters' }
  }

  const sentiment = typeof body.sentiment === 'string' ? body.sentiment.trim() : ''
  if (!sentiment || sentiment.length > 300) {
    return { ok: false, error: 'sentiment must be 1-300 characters' }
  }

  if (body.sourceUrl !== undefined && body.sourceUrl !== null && body.sourceUrl !== '') {
    if (typeof body.sourceUrl !== 'string' || !isAllowedSourceUrl(body.sourceUrl)) {
      return { ok: false, error: 'sourceUrl must be a valid http(s) URL' }
    }
  }

  const fx = validateForexImpacts(body.forexImpacts)
  if (!fx.ok) return fx

  const publisher =
    typeof body.publisher === 'string' && body.publisher.trim()
      ? body.publisher.trim().slice(0, 120)
      : null

  return {
    ok: true,
    data: {
      headline,
      country,
      lat,
      lon,
      impactLevel: body.impactLevel as ImpactLevel,
      category: body.category as EventCategory,
      summary,
      sentiment,
      forexImpacts: fx.data,
      isMarketMoving: Boolean(body.isMarketMoving),
      sourceUrl:
        typeof body.sourceUrl === 'string' && body.sourceUrl.trim()
          ? body.sourceUrl.trim()
          : null,
      publisher,
    },
  }
}

/**
 * Validate PATCH /api/events/[id] body.
 * Immutable provenance fields (`published_at`, `ingested_at`, `source_url`,
 * `publisher`, `provenance`, `created_by`) are NEVER accepted or overwritten.
 */
export function validatePatchEventBody(raw: unknown): ValidationResult<Record<string, unknown>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request body' }
  }
  const body = raw as Record<string, unknown>
  const updates: Record<string, unknown> = {}

  if (body.headline !== undefined) {
    if (typeof body.headline !== 'string' || !body.headline.trim() || body.headline.trim().length > 200) {
      return { ok: false, error: 'headline must be 1-200 characters' }
    }
    updates.headline = body.headline.trim()
  }

  if (body.country !== undefined) {
    if (typeof body.country !== 'string' || !body.country.trim() || body.country.trim().length > 100) {
      return { ok: false, error: 'country must be 1-100 characters' }
    }
    updates.country = body.country.trim()
  }

  if (body.lat !== undefined) {
    const lat = Number(body.lat)
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) {
      return { ok: false, error: 'lat must be a finite number between -90 and 90' }
    }
    updates.lat = lat
  }

  if (body.lon !== undefined) {
    const lon = Number(body.lon)
    if (!Number.isFinite(lon) || Math.abs(lon) > 180) {
      return { ok: false, error: 'lon must be a finite number between -180 and 180' }
    }
    updates.lon = lon
  }

  if (body.impactLevel !== undefined) {
    if (typeof body.impactLevel !== 'string' || !ALLOWED_IMPACT_LEVELS.has(body.impactLevel as ImpactLevel)) {
      return { ok: false, error: 'Invalid impactLevel' }
    }
    updates.impact_level = body.impactLevel
  }

  if (body.category !== undefined) {
    if (typeof body.category !== 'string' || !ALLOWED_CATEGORIES.has(body.category as EventCategory)) {
      return { ok: false, error: 'Invalid category' }
    }
    updates.category = body.category
  }

  if (body.summary !== undefined) {
    if (typeof body.summary !== 'string' || !body.summary.trim() || body.summary.trim().length > 1000) {
      return { ok: false, error: 'summary must be 1-1000 characters' }
    }
    updates.summary = body.summary.trim()
  }

  if (body.sentiment !== undefined) {
    if (typeof body.sentiment !== 'string' || !body.sentiment.trim() || body.sentiment.trim().length > 300) {
      return { ok: false, error: 'sentiment must be 1-300 characters' }
    }
    updates.sentiment = body.sentiment.trim()
  }

  if (body.forexImpacts !== undefined) {
    const fx = validateForexImpacts(body.forexImpacts)
    if (!fx.ok) return fx
    updates.forex_impacts = fx.data
  }

  if (body.isMarketMoving !== undefined) {
    if (typeof body.isMarketMoving !== 'boolean') {
      return { ok: false, error: 'isMarketMoving must be a boolean' }
    }
    updates.is_market_moving = body.isMarketMoving
  }

  if (Object.keys(updates).length === 0) {
    return {
      ok: false,
      error: 'No mutable update fields supplied (provenance and timestamps are immutable)',
    }
  }

  return { ok: true, data: updates }
}

/**
 * Public allowlist serializer for event documents.
 * Guarantees private administrator identity fields (`actor_uid`, `actor_email`,
 * `actor_role`, `updated_by_uid`, `updated_by_email`, `updated_by_role`, `audit_at`)
 * are NEVER exposed in public API responses.
 */
export function sanitizePublicEvent(
  id: string,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const sourceUrl =
    typeof row.source_url === 'string' && isAllowedSourceUrl(row.source_url)
      ? row.source_url
      : undefined
  const createdBy = String(row.created_by || 'manual')
  const provenance =
    typeof row.provenance === 'string'
      ? row.provenance
      : createdBy === 'seed-fallback'
        ? 'demo'
        : createdBy === 'rss-ai'
          ? 'source-ai'
          : createdBy === 'rss-direct'
            ? 'source-rss'
            : createdBy === 'manual'
              ? 'manual'
              : sourceUrl
                ? 'source-rss'
                : 'legacy-ai'

  const rawScore = Number(row.confidence_score)
  const confidenceScore =
    !Number.isFinite(rawScore) || rawScore < 0
      ? 0
      : rawScore <= 1
        ? Math.round(rawScore * 100)
        : Math.min(100, Math.round(rawScore))

  return {
    id,
    headline: String(row.headline || ''),
    country: String(row.country || 'Unknown'),
    lat: Number(row.lat),
    lon: Number(row.lon),
    coordPrecision: row.coord_precision || undefined,
    impactLevel: row.impact_level,
    category: row.category,
    summary: String(row.summary || ''),
    sentiment: String(row.sentiment || ''),
    forexImpacts: Array.isArray(row.forex_impacts) ? row.forex_impacts : [],
    confidenceScore,
    isMarketMoving: Boolean(row.is_market_moving),
    publishedAt: String(row.published_at || ''),
    ingestedAt: typeof row.ingested_at === 'string' ? row.ingested_at : undefined,
    expiresAt: String(row.expires_at || ''),
    sourceUrl,
    publisher: typeof row.publisher === 'string' ? row.publisher : undefined,
    provenance,
    createdBy,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  }
}
