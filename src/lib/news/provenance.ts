import { createHash } from 'node:crypto'
import type { EventCategory, ForexImpact, ImpactLevel } from '@/store/types'
import { canonicalizeUrl, isAllowedSourceUrl } from '../security/auth.ts'

export type DataFreshness = 'live' | 'delayed' | 'stale' | 'expired' | 'unavailable'

export interface FreshnessInfo {
  status: DataFreshness
  ageMs: number | null
  ageMinutes: number | null
}

/**
 * Classify how fresh an ISO timestamp is relative to `nowMs`.
 * Default thresholds target forex/live feeds:
 *   live <= 15m, delayed <= 2h, stale <= 24h, expired > 24h
 */
export function classifyDataFreshness(
  isoTimestamp: string | null | undefined,
  thresholds: { liveMs?: number; delayedMs?: number; staleMs?: number } = {},
  nowMs = Date.now(),
): FreshnessInfo {
  if (!isoTimestamp) {
    return { status: 'unavailable', ageMs: null, ageMinutes: null }
  }
  const ts = Date.parse(isoTimestamp)
  if (!Number.isFinite(ts)) {
    return { status: 'unavailable', ageMs: null, ageMinutes: null }
  }
  const liveMs = thresholds.liveMs ?? 15 * 60_000
  const delayedMs = thresholds.delayedMs ?? 2 * 60 * 60_000
  const staleMs = thresholds.staleMs ?? 24 * 60 * 60_000

  const ageMs = Math.max(0, nowMs - ts)
  const ageMinutes = Math.round(ageMs / 60_000)

  if (ageMs <= liveMs) return { status: 'live', ageMs, ageMinutes }
  if (ageMs <= delayedMs) return { status: 'delayed', ageMs, ageMinutes }
  if (ageMs <= staleMs) return { status: 'stale', ageMs, ageMinutes }
  return { status: 'expired', ageMs, ageMinutes }
}

/**
 * Extract a readable publisher label from a URL if feed title is unavailable.
 */
export function extractPublisherFromUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '')
  } catch {
    return 'Unknown Publisher'
  }
}

/**
 * Deterministic Firestore document ID derived from canonical source URL.
 * Ensures repeated RSS ingestion is idempotent and never creates duplicates.
 */
export function buildEventDocId(sourceUrl: string): string {
  const canonical = canonicalizeUrl(sourceUrl)
  const digest = createHash('sha256').update(canonical).digest('hex').slice(0, 24)
  return `rss_${digest}`
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'at', 'by',
  'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'after', 'over', 'amid',
  'into', 'says', 'say', 'report', 'reports', 'new', 'news', 'update', 'updates',
])

export function headlineTokens(title: string): Set<string> {
  const normalized = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
  return new Set(normalized)
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const token of a) {
    if (b.has(token)) intersection++
  }
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

export interface GroundableRSSItem {
  title: string
  link: string
  pubDate: string
  publisher: string
  guid?: string
  contentSnippet?: string
}

/**
 * Deduplicate RSS items by canonical URL, GUID, and near-duplicate headline similarity.
 */
export function deduplicateNewsItems<T extends GroundableRSSItem>(
  items: T[],
  similarityThreshold = 0.72,
): T[] {
  const seenUrls = new Set<string>()
  const seenGuids = new Set<string>()
  const keptTokens: Set<string>[] = []
  const result: T[] = []

  for (const item of items) {
    const canonical = canonicalizeUrl(item.link || '')
    if (canonical && seenUrls.has(canonical)) continue
    if (item.guid && seenGuids.has(item.guid)) continue

    const tokens = headlineTokens(item.title)
    const isNearDuplicate =
      tokens.size >= 3 &&
      keptTokens.some((existing) => jaccardSimilarity(tokens, existing) >= similarityThreshold)
    if (isNearDuplicate) continue

    if (canonical) seenUrls.add(canonical)
    if (item.guid) seenGuids.add(item.guid)
    if (tokens.size >= 3) keptTokens.push(tokens)
    result.push(item)
  }

  return result
}

/**
 * Parse and strictly validate an external publication date.
 * Returns ISO string or null — NEVER fabricates Date.now().
 * Rejects dates > 1 hour in the future (skew guard).
 */
export function parseRealPublicationDate(
  raw: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!raw || typeof raw !== 'string') return null
  const ms = Date.parse(raw)
  if (!Number.isFinite(ms)) return null
  if (ms > nowMs + 60 * 60_000) return null // Reject obviously future dates
  if (ms < Date.UTC(2020, 0, 1)) return null // Reject bogus epoch/ancient dates
  return new Date(ms).toISOString()
}

export const VALID_CATEGORIES = new Set<EventCategory>([
  'Geopolitical', 'Central Bank', 'Macro', 'Political',
  'Crisis', 'Sanctions', 'Earnings', 'Natural Disaster',
])

export const VALID_IMPACT_LEVELS = new Set<ImpactLevel>([
  'Critical', 'High', 'Medium', 'Low',
])

export function sanitizeCategory(raw: string): EventCategory {
  if (VALID_CATEGORIES.has(raw as EventCategory)) return raw as EventCategory
  const r = (raw || '').toLowerCase()
  if (r.includes('central bank') || r.includes('monetary') || r.includes('rate') || r.includes('fed ') || r.includes('ecb') || r.includes('boj')) return 'Central Bank'
  if (r.includes('sanction') || r.includes('embargo') || r.includes('tariff')) return 'Sanctions'
  if (r.includes('earthquake') || r.includes('flood') || r.includes('hurricane') || r.includes('wildfire') || r.includes('tsunami') || r.includes('disaster') || r.includes('storm')) return 'Natural Disaster'
  if (r.includes('war') || r.includes('military') || r.includes('conflict') || r.includes('missile') || r.includes('airstrike') || r.includes('nuclear') || r.includes('ceasefire') || r.includes('nato') || r.includes('geo')) return 'Geopolitical'
  if (r.includes('crisis') || r.includes('emergency') || r.includes('collapse') || r.includes('default')) return 'Crisis'
  if (r.includes('election') || r.includes('parliament') || r.includes('minister') || r.includes('president') || r.includes('diplomat') || r.includes('politic') || r.includes('government')) return 'Political'
  if (r.includes('earning') || r.includes('profit') || r.includes('revenue') || r.includes('quarter')) return 'Earnings'
  return 'Macro'
}

export function classifyImpactFromText(title: string, snippet = ''): ImpactLevel {
  const text = `${title} ${snippet}`.toLowerCase()
  const critical = ['war', 'invasion', 'nuclear', 'missile', 'airstrike', 'coup', 'default', 'bank failure', 'earthquake', 'tsunami', 'hurricane', 'emergency rate']
  const high = ['federal reserve', 'ecb', 'boj', 'central bank', 'interest rate', 'sanction', 'tariff', 'trade war', 'inflation', 'gdp', 'ceasefire', 'conflict', 'military', 'oil', 'wildfire', 'flood']
  const medium = ['election', 'summit', 'treaty', 'policy', 'parliament', 'president', 'economy', 'currency', 'bond', 'earnings', 'market']
  if (critical.some((k) => text.includes(k))) return 'Critical'
  if (high.some((k) => text.includes(k))) return 'High'
  if (medium.some((k) => text.includes(k))) return 'Medium'
  return 'Low'
}

// Country-level coordinate lookup (explicitly approximate — marked coord_precision: 'country')
export const COUNTRY_COORDS: Record<string, { lat: number; lon: number; name: string }> = {
  'united states': { lat: 38.8951, lon: -77.0364, name: 'United States' },
  'u.s.': { lat: 38.8951, lon: -77.0364, name: 'United States' },
  'usa': { lat: 38.8951, lon: -77.0364, name: 'United States' },
  'washington': { lat: 38.8951, lon: -77.0364, name: 'United States' },
  'federal reserve': { lat: 38.8951, lon: -77.0364, name: 'United States' },
  'united kingdom': { lat: 51.5074, lon: -0.1278, name: 'United Kingdom' },
  'britain': { lat: 51.5074, lon: -0.1278, name: 'United Kingdom' },
  'uk': { lat: 51.5074, lon: -0.1278, name: 'United Kingdom' },
  'london': { lat: 51.5074, lon: -0.1278, name: 'United Kingdom' },
  'germany': { lat: 52.52, lon: 13.405, name: 'Germany' },
  'berlin': { lat: 52.52, lon: 13.405, name: 'Germany' },
  'france': { lat: 48.8566, lon: 2.3522, name: 'France' },
  'paris': { lat: 48.8566, lon: 2.3522, name: 'France' },
  'eurozone': { lat: 50.1109, lon: 8.6821, name: 'Eurozone' },
  'european union': { lat: 50.8503, lon: 4.3517, name: 'European Union' },
  'ecb': { lat: 50.1109, lon: 8.6821, name: 'Eurozone' },
  'china': { lat: 39.9042, lon: 116.4074, name: 'China' },
  'beijing': { lat: 39.9042, lon: 116.4074, name: 'China' },
  'taiwan': { lat: 25.033, lon: 121.5654, name: 'Taiwan' },
  'japan': { lat: 35.6762, lon: 139.6503, name: 'Japan' },
  'tokyo': { lat: 35.6762, lon: 139.6503, name: 'Japan' },
  'south korea': { lat: 37.5665, lon: 126.978, name: 'South Korea' },
  'north korea': { lat: 39.0392, lon: 125.7625, name: 'North Korea' },
  'india': { lat: 28.6139, lon: 77.209, name: 'India' },
  'pakistan': { lat: 33.6844, lon: 73.0479, name: 'Pakistan' },
  'russia': { lat: 55.7558, lon: 37.6173, name: 'Russia' },
  'moscow': { lat: 55.7558, lon: 37.6173, name: 'Russia' },
  'ukraine': { lat: 50.4501, lon: 30.5234, name: 'Ukraine' },
  'kyiv': { lat: 50.4501, lon: 30.5234, name: 'Ukraine' },
  'israel': { lat: 31.7683, lon: 35.2137, name: 'Israel' },
  'gaza': { lat: 31.5017, lon: 34.4668, name: 'Gaza' },
  'palestine': { lat: 31.5017, lon: 34.4668, name: 'Palestine' },
  'iran': { lat: 35.6892, lon: 51.389, name: 'Iran' },
  'tehran': { lat: 35.6892, lon: 51.389, name: 'Iran' },
  'iraq': { lat: 33.3152, lon: 44.3661, name: 'Iraq' },
  'syria': { lat: 33.5138, lon: 36.2765, name: 'Syria' },
  'lebanon': { lat: 33.8886, lon: 35.4955, name: 'Lebanon' },
  'yemen': { lat: 15.3694, lon: 44.191, name: 'Yemen' },
  'saudi arabia': { lat: 24.6877, lon: 46.7219, name: 'Saudi Arabia' },
  'uae': { lat: 24.4539, lon: 54.3773, name: 'UAE' },
  'qatar': { lat: 25.2854, lon: 51.531, name: 'Qatar' },
  'turkey': { lat: 39.9334, lon: 32.8597, name: 'Turkey' },
  'egypt': { lat: 30.0444, lon: 31.2357, name: 'Egypt' },
  'south africa': { lat: -25.7479, lon: 28.2293, name: 'South Africa' },
  'nigeria': { lat: 9.0765, lon: 7.3986, name: 'Nigeria' },
  'kenya': { lat: -1.2921, lon: 36.8219, name: 'Kenya' },
  'sudan': { lat: 15.5007, lon: 32.5599, name: 'Sudan' },
  'ethiopia': { lat: 9.032, lon: 38.7469, name: 'Ethiopia' },
  'brazil': { lat: -15.7975, lon: -47.8919, name: 'Brazil' },
  'argentina': { lat: -34.6037, lon: -58.3816, name: 'Argentina' },
  'mexico': { lat: 19.4326, lon: -99.1332, name: 'Mexico' },
  'venezuela': { lat: 10.4806, lon: -66.9036, name: 'Venezuela' },
  'canada': { lat: 45.4215, lon: -75.6972, name: 'Canada' },
  'australia': { lat: -35.2809, lon: 149.13, name: 'Australia' },
  'new zealand': { lat: -41.2865, lon: 174.7762, name: 'New Zealand' },
  'indonesia': { lat: -6.2088, lon: 106.8456, name: 'Indonesia' },
  'philippines': { lat: 14.5995, lon: 120.9842, name: 'Philippines' },
  'vietnam': { lat: 21.0285, lon: 105.8542, name: 'Vietnam' },
  'thailand': { lat: 13.7563, lon: 100.5018, name: 'Thailand' },
  'singapore': { lat: 1.3521, lon: 103.8198, name: 'Singapore' },
  'italy': { lat: 41.9028, lon: 12.4964, name: 'Italy' },
  'spain': { lat: 40.4168, lon: -3.7038, name: 'Spain' },
  'poland': { lat: 52.2297, lon: 21.0122, name: 'Poland' },
  'netherlands': { lat: 52.3676, lon: 4.9041, name: 'Netherlands' },
  'switzerland': { lat: 46.9481, lon: 7.4474, name: 'Switzerland' },
  'sweden': { lat: 59.3293, lon: 18.0686, name: 'Sweden' },
  'norway': { lat: 59.9139, lon: 10.7522, name: 'Norway' },
  'greece': { lat: 37.9838, lon: 23.7275, name: 'Greece' },
  'bangladesh': { lat: 23.8103, lon: 90.4125, name: 'Bangladesh' },
  'myanmar': { lat: 19.7633, lon: 96.0785, name: 'Myanmar' },
  'afghanistan': { lat: 34.5553, lon: 69.2075, name: 'Afghanistan' },
  'colombia': { lat: 4.711, lon: -74.0721, name: 'Colombia' },
  'chile': { lat: -33.4489, lon: -70.6693, name: 'Chile' },
  'peru': { lat: -12.0464, lon: -77.0428, name: 'Peru' },
  'hong kong': { lat: 22.3193, lon: 114.1694, name: 'Hong Kong' },
  'kazakhstan': { lat: 51.1801, lon: 71.446, name: 'Kazakhstan' },
  'hungary': { lat: 47.4979, lon: 19.0402, name: 'Hungary' },
  'romania': { lat: 44.4268, lon: 26.1025, name: 'Romania' },
  'morocco': { lat: 33.9716, lon: -6.8498, name: 'Morocco' },
  'algeria': { lat: 36.7372, lon: 3.0865, name: 'Algeria' },
  'libya': { lat: 32.902, lon: 13.18, name: 'Libya' },
  'ghana': { lat: 5.6037, lon: -0.187, name: 'Ghana' },
  'cuba': { lat: 23.1136, lon: -82.3666, name: 'Cuba' },
  'haiti': { lat: 18.5944, lon: -72.3074, name: 'Haiti' },
  'europe': { lat: 50.1109, lon: 8.6821, name: 'Europe' },
}

const SORTED_KEYS = Object.keys(COUNTRY_COORDS).sort((a, b) => b.length - a.length)

/**
 * Resolve approximate country-level coordinates from text using word boundaries.
 */
export function geocodeFromText(
  text: string,
): { lat: number; lon: number; name: string } | null {
  const lower = text.toLowerCase()
  for (const key of SORTED_KEYS) {
    const idx = lower.indexOf(key)
    if (idx === -1) continue
    const before = idx > 0 ? lower[idx - 1] : ' '
    const after = idx + key.length < lower.length ? lower[idx + key.length] : ' '
    if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) continue
    return COUNTRY_COORDS[key]
  }
  return null
}

/**
 * Sanitize AI-generated qualitative forex impacts.
 * Explicitly strips fabricated numerical percentage moves — presents only
 * qualitative direction/magnitude/reasoning marked as unverified analysis.
 */
export function sanitizeQualitativeForexImpacts(raw: unknown): ForexImpact[] {
  if (!Array.isArray(raw)) return []
  const validPairs = /^[A-Z]{3}\/[A-Z]{3}$/
  const validMags = new Set(['Large', 'Medium', 'Small'])
  const out: ForexImpact[] = []

  for (const item of raw.slice(0, 3)) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const pair = typeof rec.pair === 'string' ? rec.pair.trim().toUpperCase() : ''
    if (!validPairs.test(pair)) continue
    const dir = rec.direction === 1 || rec.direction === -1 ? rec.direction : null
    if (dir === null) continue
    const magnitude =
      typeof rec.magnitude === 'string' && validMags.has(rec.magnitude)
        ? (rec.magnitude as 'Large' | 'Medium' | 'Small')
        : 'Small'
    const reasoning =
      typeof rec.reasoning === 'string' ? rec.reasoning.trim().slice(0, 220) : ''
    if (!reasoning) continue
    out.push({
      pair,
      direction: dir,
      magnitude,
      // Explicitly qualitative — never fabricate a percentage move
      reasoning,
      analysisType: 'qualitative-unverified',
    })
  }
  return out
}

export interface GroundedCandidateInput {
  sourceIndex?: unknown
  headline?: unknown
  country?: unknown
  lat?: unknown
  lon?: unknown
  impactLevel?: unknown
  category?: unknown
  summary?: unknown
  sentiment?: unknown
  forexImpacts?: unknown
}

export interface VerifiedGroundedEvent {
  docId: string
  headline: string
  country: string
  lat: number
  lon: number
  coordPrecision: 'country' | 'ai-approx'
  impactLevel: ImpactLevel
  category: EventCategory
  summary: string
  sentiment: string
  forexImpacts: ForexImpact[]
  sourceUrl: string
  publisher: string
  publishedAt: string
  ingestedAt: string
  expiresAt: string
  provenance: 'source-ai' | 'source-rss'
  createdBy: 'rss-ai' | 'rss-direct'
}

/**
 * Strictly validate an LLM-extracted event against the supplied RSS source items.
 * Rejects any event that lacks a valid grounded `sourceIndex`, valid source URL,
 * or valid original publication timestamp. Never fabricates timestamps or move %.
 */
export function matchGroundedSource(
  candidate: GroundedCandidateInput,
  sourceItems: GroundableRSSItem[],
  ingestedAtIso: string,
): VerifiedGroundedEvent | null {
  const idx =
    typeof candidate.sourceIndex === 'number' && Number.isInteger(candidate.sourceIndex)
      ? candidate.sourceIndex - 1 // 1-indexed in prompt
      : -1
  if (idx < 0 || idx >= sourceItems.length) return null

  const source = sourceItems[idx]
  if (!isAllowedSourceUrl(source.link)) return null
  const publishedAt = parseRealPublicationDate(source.pubDate)
  if (!publishedAt) return null

  const headline = source.title.trim().slice(0, 140)
  if (headline.length < 10) return null

  const geoFromText = geocodeFromText(
    `${source.title} ${source.contentSnippet ?? ''} ${typeof candidate.country === 'string' ? candidate.country : ''}`,
  )

  let lat: number
  let lon: number
  let country: string
  let coordPrecision: 'country' | 'ai-approx'

  if (geoFromText) {
    lat = geoFromText.lat
    lon = geoFromText.lon
    country = geoFromText.name
    coordPrecision = 'country'
  } else if (
    typeof candidate.lat === 'number' &&
    typeof candidate.lon === 'number' &&
    Number.isFinite(candidate.lat) &&
    Number.isFinite(candidate.lon) &&
    Math.abs(candidate.lat) <= 90 &&
    Math.abs(candidate.lon) <= 180 &&
    !(Math.abs(candidate.lat) < 0.1 && Math.abs(candidate.lon) < 0.1)
  ) {
    lat = candidate.lat
    lon = candidate.lon
    country = typeof candidate.country === 'string' && candidate.country.trim()
      ? candidate.country.trim().slice(0, 80)
      : 'Global'
    coordPrecision = 'ai-approx'
  } else {
    return null
  }

  const impactLevel =
    typeof candidate.impactLevel === 'string' &&
    VALID_IMPACT_LEVELS.has(candidate.impactLevel as ImpactLevel)
      ? (candidate.impactLevel as ImpactLevel)
      : classifyImpactFromText(source.title, source.contentSnippet)

  const category = sanitizeCategory(
    typeof candidate.category === 'string' ? candidate.category : source.title,
  )

  const rawSummary = typeof candidate.summary === 'string' ? candidate.summary.trim() : ''
  const summary = (rawSummary || source.contentSnippet || source.title).slice(0, 450)
  const sentiment =
    typeof candidate.sentiment === 'string' && candidate.sentiment.trim()
      ? candidate.sentiment.trim().slice(0, 180)
      : 'Neutral / undetermined'

  const expiresAt = new Date(Date.parse(publishedAt) + 72 * 3_600_000).toISOString()

  return {
    docId: buildEventDocId(source.link),
    headline,
    country,
    lat,
    lon,
    coordPrecision,
    impactLevel,
    category,
    summary,
    sentiment,
    forexImpacts: sanitizeQualitativeForexImpacts(candidate.forexImpacts),
    sourceUrl: canonicalizeUrl(source.link),
    publisher: source.publisher || extractPublisherFromUrl(source.link),
    publishedAt,
    ingestedAt: ingestedAtIso,
    expiresAt,
    provenance: 'source-ai',
    createdBy: 'rss-ai',
  }
}
