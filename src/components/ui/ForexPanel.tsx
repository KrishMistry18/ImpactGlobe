"use client";

import { useState } from "react";
import { useGlobeStore } from "@/store/useGlobeStore";
import { useForex } from "@/hooks/useForex";
import { SparklineChart } from "./SparklineChart";
import { Panel, PanelEmpty } from "./Panel";
import {
  TrendingUp,
  TrendingDown,
  RefreshCw,
  CandlestickChart,
  AlertTriangle,
  Clock,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import type { ForexStatus } from "@/store/types";

function statusBadge(status: ForexStatus): { label: string; className: string } {
  switch (status) {
    case "live":
      return { label: "LIVE", className: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30" };
    case "delayed":
      return { label: "DELAYED", className: "bg-sky-500/15 text-sky-300 border-sky-400/30" };
    case "stale":
      return { label: "STALE CACHE", className: "bg-amber-500/15 text-amber-300 border-amber-400/30" };
    case "expired":
      return { label: "EXPIRED CACHE", className: "bg-rose-500/15 text-rose-300 border-rose-400/30" };
    case "rate_limited":
      return { label: "RATE LIMITED", className: "bg-amber-500/15 text-amber-300 border-amber-400/30" };
    default:
      return { label: "UNAVAILABLE", className: "bg-bg-elevated text-text-muted border-border-subtle" };
  }
}

function safeFormatAge(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "unknown";
  return formatDistanceToNow(new Date(ms), { addSuffix: true });
}

export function ForexPanel() {
  const events = useGlobeStore((s) => s.events);
  const { pairs, status, provider, lastUpdated, quoteObservedAt, isStale, refreshing: bgRefreshing, warning, isLoading, refresh } = useForex();
  const [refreshing, setRefreshing] = useState(false);

  const badge =
    isLoading && pairs.length === 0
      ? { label: "LOADING", className: "bg-bg-elevated text-text-muted border-border-subtle" }
      : statusBadge(status);

  const top = [...pairs]
    .sort((a, b) => Math.abs(b.changePercent24h) - Math.abs(a.changePercent24h))
    .slice(0, 6);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setTimeout(() => setRefreshing(false), 800);
    }
  };

  return (
    <Panel
      title="FX Markets"
      icon={<CandlestickChart className="h-4 w-4" />}
      subtitle={`${provider} · 5 major pairs`}
      actions={
        <div className="flex items-center gap-1.5">
          <span className={`rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-wider ${badge.className}`}>
            {badge.label}
          </span>
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="rounded-md p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary disabled:opacity-50"
            title="Re-read forex cache"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing || bgRefreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      }
    >
      {/* Explicit staleness / outage / refresh notice */}
      {(warning || bgRefreshing) && (
        <div
          className={`flex items-start gap-2 border-b px-4 py-2.5 text-[11px] ${
            status === "expired"
              ? "border-rose-400/25 bg-rose-500/10 text-rose-200"
              : "border-amber-400/25 bg-amber-400/10 text-amber-200"
          }`}
        >
          {bgRefreshing ? (
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-pulse" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {warning}
            {bgRefreshing ? " Background refresh queued (free-tier paced)." : ""}
          </span>
        </div>
      )}

      {isLoading && top.length === 0 ? (
        <PanelEmpty message="Loading cached forex quotes…" icon={<CandlestickChart className="h-9 w-9" />} />
      ) : top.length === 0 ? (
        <PanelEmpty
          message={status === "rate_limited" ? "Forex provider rate limited" : "Forex data unavailable"}
          hint="Configure TWELVE_DATA_API_KEY and run an authenticated refresh."
          icon={<CandlestickChart className="h-9 w-9" />}
        />
      ) : (
        <div className="divide-y divide-border-subtle/50">
          {(lastUpdated || quoteObservedAt) && (
            <div className="space-y-0.5 bg-bg-card/40 px-4 py-1.5 text-[10px] text-text-muted">
              {quoteObservedAt && (
                <div>
                  Quote observed: {safeFormatAge(quoteObservedAt)} ({new Date(quoteObservedAt).toISOString().slice(0, 16).replace("T", " ")} UTC)
                </div>
              )}
              {lastUpdated && (
                <div>
                  Cache fetched: {safeFormatAge(lastUpdated)} ({new Date(lastUpdated).toISOString().slice(0, 16).replace("T", " ")} UTC)
                </div>
              )}
            </div>
          )}
          {top.map((p) => {
            const up = p.changePercent24h >= 0;
            const driver = p.drivingEventId
              ? events.find((e) => e.id === p.drivingEventId)
              : null;
            const pairBadge = statusBadge(p.freshness ?? status);
            const color = up ? "var(--color-impact-medium)" : "var(--color-impact-critical)";
            return (
              <div
                key={p.pair}
                className={`p-4 transition-colors hover:bg-white/[0.02] ${isStale ? "opacity-85" : ""}`}
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold text-text-primary">{p.pair}</span>
                    {up ? (
                      <TrendingUp className="h-4 w-4 text-impact-medium" />
                    ) : (
                      <TrendingDown className="h-4 w-4 text-impact-critical" />
                    )}
                  </div>
                  <span className="text-sm font-semibold" style={{ color }}>
                    {up ? "+" : ""}
                    {p.changePercent24h.toFixed(2)}%
                  </span>
                </div>
                <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-text-muted">
                  <span>{p.currentPrice.toFixed(p.pair.includes("JPY") ? 3 : 5)}</span>
                  <span>
                    {p.change24h >= 0 ? "+" : ""}
                    {p.change24h.toFixed(p.pair.includes("JPY") ? 3 : 5)}
                  </span>
                </div>
                {p.sparklineData.length > 1 && (
                  <SparklineChart
                    data={p.sparklineData}
                    width={240}
                    height={32}
                    color={up ? "#3ba776" : "#f0524f"}
                    strokeWidth={2}
                  />
                )}
                {driver && (
                  <div className="mt-2 rounded-md bg-bg-card/60 p-2 text-[11px] leading-tight text-text-muted">
                    <span className="font-medium text-text-secondary">Related event: </span>
                    {driver.headline.slice(0, 60)}
                    {driver.headline.length > 60 ? "…" : ""}
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between text-[10px] text-text-muted">
                  <div className="space-y-0.5">
                    <div>
                      Observed:{" "}
                      {p.providerTimestamp
                        ? safeFormatAge(p.providerTimestamp)
                        : "unknown"}
                    </div>
                    <div>Fetched: {safeFormatAge(p.lastUpdated)}</div>
                  </div>
                  <span className={`rounded border px-1.5 py-0.5 text-[8px] font-bold ${pairBadge.className}`}>
                    {pairBadge.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
