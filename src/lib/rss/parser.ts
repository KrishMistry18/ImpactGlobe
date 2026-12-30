import Parser from 'rss-parser'
import { isSafePublicUrl } from '@/lib/security/auth'
import { extractPublisherFromUrl, parseRealPublicationDate } from '@/lib/news/provenance'

/**
 * SSRF-safe RSS feed parser for public news sources.
 * Only accepts valid http(s) public URLs and preserves original publication dates.
 * Items without a real publication date or valid link are dropped — never stamped with Date.now().
 */

export interface RSSItem {
  title: string
  link: string
  pubDate: string
  publisher: string
  content?: string
  contentSnippet?: string
  guid?: string
  categories?: string[]
  creator?: string
}

export interface RSSFeed {
  title: string
  description?: string
  link: string
  items: RSSItem[]
}

const parser = new Parser({
  timeout: 8000,
  headers: {
    'User-Agent': 'ImpactGlobe/1.0 (+https://impact-globe.vercel.app)',
    'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  },
})

/**
 * Parse an RSS feed from a validated public URL.
 */
export async function parseRSSFeed(url: string, fallbackPublisher?: string): Promise<RSSFeed> {
  if (!isSafePublicUrl(url)) {
    throw new Error(`Blocked unsafe RSS URL: ${url}`)
  }

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    let xml = ''
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'ImpactGlobe/1.0 (+https://impact-globe.vercel.app)',
          'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
        signal: controller.signal,
        redirect: 'follow',
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      // Guard against redirect to a private address
      if (response.url && !isSafePublicUrl(response.url)) {
        throw new Error('Blocked unsafe redirect target')
      }
      const contentLength = Number(response.headers.get('content-length') || 0)
      if (contentLength > 5 * 1024 * 1024) {
        throw new Error('Feed exceeds 5MB limit')
      }
      xml = await response.text()
    } finally {
      clearTimeout(timer)
    }

    const feed = await parser.parseString(xml)
    const publisher = (feed.title || fallbackPublisher || extractPublisherFromUrl(url)).trim()

    const items: RSSItem[] = []
    for (const item of feed.items || []) {
      const title = (item.title || '').replace(/\s+/g, ' ').trim()
      const link = (item.link || '').trim()
      const realDate = parseRealPublicationDate(item.isoDate || item.pubDate)
      if (!title || !link || !realDate) continue
      if (!isSafePublicUrl(link)) continue

      items.push({
        title,
        link,
        pubDate: realDate,
        publisher,
        content: item.content,
        contentSnippet: (item.contentSnippet || '').replace(/\s+/g, ' ').trim(),
        guid: item.guid || link,
        categories: item.categories,
        creator: item.creator,
      })
    }

    return {
      title: publisher,
      description: feed.description,
      link: feed.link || url,
      items,
    }
  } catch (error) {
    throw new Error(
      `RSS parse error (${extractPublisherFromUrl(url)}): ${error instanceof Error ? error.message : 'Unknown error'}`,
    )
  }
}

/**
 * Parse multiple RSS feeds in parallel, tolerating individual feed failures.
 */
export async function parseMultipleFeeds(
  sources: Array<{ name: string; url: string }>,
): Promise<{ feeds: RSSFeed[]; failedCount: number }> {
  const safeSources = sources.filter((s) => isSafePublicUrl(s.url))
  const results = await Promise.allSettled(
    safeSources.map((s) => parseRSSFeed(s.url, s.name)),
  )

  const feeds: RSSFeed[] = []
  let failedCount = 0
  for (const result of results) {
    if (result.status === 'fulfilled') feeds.push(result.value)
    else failedCount++
  }

  return { feeds, failedCount }
}

/**
 * Filter RSS items by date (only items strictly newer than the given date).
 */
export function filterNewItems(items: RSSItem[], since: Date): RSSItem[] {
  const sinceMs = since.getTime()
  return items.filter((item) => {
    const ms = Date.parse(item.pubDate)
    return Number.isFinite(ms) && ms > sinceMs
  })
}

/**
 * Deduplicate RSS items by GUID or link.
 */
export function deduplicateItems(items: RSSItem[]): RSSItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = item.guid || item.link
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
