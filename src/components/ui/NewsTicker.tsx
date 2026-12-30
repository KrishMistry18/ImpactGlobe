'use client'

import { useRef } from 'react'
import { useGlobeStore } from '@/store/useGlobeStore'
import { getDemoEvents } from '@/hooks/useDisplayEvents'
import { ImpactBadge } from './ImpactBadge'
import { formatTimeAgo } from '@/lib/utils/format'

export function NewsTicker() {
  const liveEvents = useGlobeStore((s) => s.events)
  const demoMode = useGlobeStore((s) => s.demoMode)
  const setSelectedEvent = useGlobeStore((s) => s.setSelectedEvent)
  const tickerRef = useRef<HTMLDivElement>(null)

  const sourceEvents = demoMode ? getDemoEvents() : liveEvents

  const sortedEvents = [...sourceEvents].sort(
    (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0),
  )

  if (sortedEvents.length === 0) return null

  const tickerEvents = [...sortedEvents, ...sortedEvents]
  const duration = Math.max(30, sortedEvents.length * 6)

  const handleMouseEnter = () => {
    if (tickerRef.current) tickerRef.current.style.animationPlayState = 'paused'
  }
  const handleMouseLeave = () => {
    if (tickerRef.current) tickerRef.current.style.animationPlayState = 'running'
  }

  return (
    <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border-subtle bg-bg-surface/95 backdrop-blur-sm">
      <div className="flex items-center gap-2 border-b border-border-subtle/50 px-3 py-0.5">
        {demoMode ? (
          <span className="text-[10px] font-semibold uppercase tracking-widest text-amber-300">
            Demo Scenarios
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="relative flex h-2 w-2">
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-widest text-emerald-300">
              Source Feed
            </span>
          </span>
        )}
        <span className="text-[10px] text-text-muted">
          {sortedEvents.length} {demoMode ? 'static sample items' : 'source-linked events'}
        </span>
        <span className="ml-auto hidden text-[10px] text-text-muted sm:inline">
          Hover to pause
        </span>
      </div>

      <div
        className="relative h-10 overflow-hidden"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <div
          ref={tickerRef}
          className="absolute flex h-full items-center gap-8 whitespace-nowrap"
          style={{ animation: `ticker ${duration}s linear infinite` }}
        >
          {tickerEvents.map((event, index) => (
            <button
              key={`${event.id}-${index}`}
              onClick={() => setSelectedEvent(event)}
              className="flex cursor-pointer items-center gap-3 whitespace-nowrap transition-opacity hover:opacity-80"
            >
              <ImpactBadge level={event.impactLevel} size="sm" />
              <span className="text-sm font-medium text-text-primary">
                {event.headline}
              </span>
              <span className="text-xs text-text-muted">•</span>
              <span className="text-xs text-text-secondary">
                {event.publisher || event.country}
              </span>
              {!demoMode && event.publishedAt && Number.isFinite(Date.parse(event.publishedAt)) && (
                <span className="text-xs text-text-muted">
                  {formatTimeAgo(event.publishedAt)}
                </span>
              )}
              <span className="inline-block w-12 border-l border-border-subtle/40" />
            </button>
          ))}
        </div>

        <div className="pointer-events-none absolute left-0 top-0 h-full w-24 bg-gradient-to-r from-bg-surface/95 to-transparent" />
        <div className="pointer-events-none absolute right-0 top-0 h-full w-24 bg-gradient-to-l from-bg-surface/95 to-transparent" />
      </div>
    </div>
  )
}
