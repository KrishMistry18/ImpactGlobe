"use client";

import { useMemo, useState } from "react";
import { useGlobeStore } from "@/store/useGlobeStore";
import { getDemoEvents } from "@/hooks/useDisplayEvents";
import {
  ChevronDown,
  ChevronUp,
  TrendingUp,
  TrendingDown,
  Minus,
  ExternalLink,
  Newspaper,
  FlaskConical,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Panel, PanelEmpty } from "./Panel";
import { IMPACT_META, IMPACT_LEVELS, impactHex, isValidCoord } from "@/lib/constants";
import type { GlobeEvent, ImpactLevel } from "@/store/types";

function safeAge(iso: string | undefined): string {
  if (!iso) return "Illustrative";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Unknown time";
  return formatDistanceToNow(new Date(ms), { addSuffix: true });
}

function ProvenanceChip({ event }: { event: GlobeEvent }) {
  if (event.provenance === "demo" || event.createdBy === "seed-fallback") {
    return (
      <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
        Demo Data
      </span>
    );
  }
  if (event.provenance === "manual" || event.createdBy === "manual") {
    return (
      <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
        Manual Submission (Unverified)
      </span>
    );
  }
  if (event.provenance === "source-ai" && event.sourceUrl) {
    return (
      <span className="rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[9px] font-medium text-sky-300">
        Source-Linked + AI Summary (Unverified)
      </span>
    );
  }
  if (event.sourceUrl) {
    return (
      <span className="rounded border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300">
        Source-Linked RSS (Not Fact-Checked)
      </span>
    );
  }
  return (
    <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
      Unverified (Legacy AI)
    </span>
  );
}

function EventRow({
  event,
  onSelect,
}: {
  event: GlobeEvent;
  onSelect: (e: GlobeEvent) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hex = impactHex(event.impactLevel);
  const fx = event.forexImpacts[0] ?? null;
  const age = safeAge(event.publishedAt);

  return (
    <div
      className="border-b border-border-subtle/40 last:border-0"
      style={{ background: expanded ? `${hex}0d` : undefined }}
    >
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 text-left transition-colors hover:bg-white/[0.03]"
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-1 inline-flex h-2 w-2 shrink-0" style={{ color: hex }}>
            <span className="live-dot h-2 w-2" />
          </span>

          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-xs font-medium leading-snug text-text-primary">
              {event.headline}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-text-muted">{event.country}</span>
              <span className="text-[10px] text-text-muted/40">·</span>
              <span className="text-[10px] text-text-muted">{age}</span>
              {event.publisher && (
                <>
                  <span className="text-[10px] text-text-muted/40">·</span>
                  <span className="text-[10px] text-text-secondary">{event.publisher}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {fx && (
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                style={{
                  color: fx.direction > 0 ? "var(--color-impact-medium)" : "var(--color-impact-critical)",
                  background: fx.direction > 0 ? "rgba(59,167,118,0.12)" : "rgba(240,82,79,0.12)",
                }}
                title="Qualitative unverified direction — not an observed price move"
              >
                {fx.pair} {fx.direction > 0 ? "↑" : "↓"}
              </span>
            )}
            {expanded ? (
              <ChevronUp className="h-3 w-3 text-text-muted/50" />
            ) : (
              <ChevronDown className="h-3 w-3 text-text-muted/50" />
            )}
          </div>
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-3">
          <p className="mb-2 text-[11px] leading-relaxed text-text-muted">
            {event.summary.slice(0, 220)}
            {event.summary.length > 220 ? "…" : ""}
          </p>

          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <ProvenanceChip event={event} />
          </div>

          {event.forexImpacts.length > 0 ? (
            <div className="mb-2 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                Qualitative FX Implications (Unverified)
              </p>
              {event.forexImpacts.map((impact, i) => (
                <div
                  key={i}
                  className="flex items-center gap-2 rounded-md bg-bg-card px-2 py-1.5"
                >
                  {impact.direction > 0 ? (
                    <TrendingUp className="h-3 w-3 shrink-0 text-impact-medium" />
                  ) : (
                    <TrendingDown className="h-3 w-3 shrink-0 text-impact-critical" />
                  )}
                  <span className="font-mono text-xs font-bold text-text-primary">
                    {impact.pair}
                  </span>
                  <span className="text-[10px] text-text-muted">{impact.magnitude}</span>
                  <span className="ml-auto max-w-[140px] text-right text-[10px] leading-snug text-text-muted/80">
                    {impact.reasoning}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="mb-2 flex items-center gap-1.5 rounded-md bg-bg-card px-2 py-1.5">
              <Minus className="h-3 w-3 text-text-muted/50" />
              <span className="text-[10px] text-text-muted">No FX assessment attached</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={() => onSelect(event)}
              className="text-[10px] font-medium text-accent hover:underline"
            >
              Inspect details →
            </button>
            {event.sourceUrl && (
              <a
                href={event.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-0.5 text-[10px] text-text-muted hover:text-text-secondary"
              >
                Source <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TierSection({
  level,
  events,
  onSelect,
}: {
  level: ImpactLevel;
  events: GlobeEvent[];
  onSelect: (e: GlobeEvent) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const meta = IMPACT_META[level];
  if (events.length === 0) return null;

  return (
    <div>
      <button
        onClick={() => setCollapsed((v) => !v)}
        className="sticky top-0 z-10 flex w-full items-center gap-2 border-y border-border-subtle/60 bg-bg-surface/90 px-4 py-1.5 backdrop-blur-sm"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: meta.hex }} />
        <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: meta.hex }}>
          {meta.label}
        </span>
        <span
          className="ml-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white"
          style={{ background: `${meta.hex}cc` }}
        >
          {events.length}
        </span>
        <span className="ml-auto text-text-muted/50">
          {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
        </span>
      </button>
      {!collapsed && events.map((e) => <EventRow key={e.id} event={e} onSelect={onSelect} />)}
    </div>
  );
}

export function NewsInsightPanel() {
  const allEvents = useGlobeStore((s) => s.events);
  const demoMode = useGlobeStore((s) => s.demoMode);
  const setDemoMode = useGlobeStore((s) => s.setDemoMode);
  const filters = useGlobeStore((s) => s.filters);
  const setSelectedEvent = useGlobeStore((s) => s.setSelectedEvent);

  const query = filters.searchQuery.trim().toLowerCase();

  const tiered = useMemo(() => {
    const source = demoMode ? getDemoEvents() : allEvents;
    const matches = source.filter((e) => {
      if (!isValidCoord(e.lat, e.lon)) return false;
      if (filters.categories.length && !filters.categories.includes(e.category)) return false;
      if (filters.impactLevels.length && !filters.impactLevels.includes(e.impactLevel)) return false;
      if (query) {
        const hay = `${e.headline} ${e.country} ${e.summary} ${e.category} ${e.publisher ?? ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const limit = query ? Infinity : 5;
    const pick = (level: ImpactLevel) =>
      matches
        .filter((e) => e.impactLevel === level)
        .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
        .slice(0, limit);
    return Object.fromEntries(IMPACT_LEVELS.map((l) => [l, pick(l)])) as Record<
      ImpactLevel,
      GlobeEvent[]
    >;
  }, [allEvents, demoMode, filters.categories, filters.impactLevels, query]);

  const total = IMPACT_LEVELS.reduce((n, t) => n + tiered[t].length, 0);

  return (
    <Panel
      title={demoMode ? "Demo Scenarios" : "News Intelligence"}
      icon={demoMode ? <FlaskConical className="h-4 w-4 text-amber-300" /> : <Newspaper className="h-4 w-4" />}
      subtitle={
        demoMode
          ? "Illustrative static data — NOT live news"
          : query
            ? `${total} result${total === 1 ? "" : "s"} for “${filters.searchQuery.trim()}”`
            : "Source-linked RSS · qualitative FX notes"
      }
      actions={
        <span className="rounded-full bg-bg-elevated px-2 py-0.5 text-[10px] font-medium text-text-muted">
          {total}
        </span>
      }
    >
      {demoMode && (
        <div className="border-b border-amber-400/20 bg-amber-400/10 px-4 py-2 text-[11px] text-amber-200">
          Demo Mode displays static sample scenarios. It is isolated from live RSS data.
        </div>
      )}

      {total === 0 ? (
        query ? (
          <PanelEmpty message="No events match your search" hint="Try a different keyword" />
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
            <PanelEmpty
              message="No live source-backed news loaded"
              hint="Source-grounded RSS ingestion has not returned recent events yet."
            />
            <button
              onClick={() => setDemoMode(true)}
              className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-400/20"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Open Demo Mode
            </button>
          </div>
        )
      ) : (
        IMPACT_LEVELS.map((tier) => (
          <TierSection
            key={tier}
            level={tier}
            events={tiered[tier]}
            onSelect={setSelectedEvent}
          />
        ))
      )}
    </Panel>
  );
}
