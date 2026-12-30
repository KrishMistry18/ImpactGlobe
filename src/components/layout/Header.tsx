"use client";

import { useGlobeStore } from "@/store/useGlobeStore";
import { FilterBar } from "@/components/ui/FilterBar";
import { isValidCoord, ENV_LAYER_META } from "@/lib/constants";
import { Globe, FlaskConical } from "lucide-react";

export function Header() {
  const events = useGlobeStore((s) => s.events);
  const demoMode = useGlobeStore((s) => s.demoMode);
  const setDemoMode = useGlobeStore((s) => s.setDemoMode);
  const activeEnvLayer = useGlobeStore((s) => s.activeEnvLayer);
  const sourceBackedCount = events.filter(
    (e) =>
      isValidCoord(e.lat, e.lon) &&
      Boolean(e.sourceUrl) &&
      e.provenance !== "demo" &&
      e.createdBy !== "seed-fallback",
  ).length;
  const layer = ENV_LAYER_META[activeEnvLayer];

  const hasLiveFeed = !demoMode && sourceBackedCount > 0;

  return (
    <header className="panel fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between gap-2 border-b border-border-subtle px-3 sm:gap-4 sm:px-5">
      {/* Brand + truthful feed status */}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent/15 text-accent">
            <Globe className="h-4 w-4" />
          </span>
          <h1 className="font-display text-base font-bold tracking-tight text-text-primary sm:text-lg">
            Impact<span className="text-accent">Globe</span>
          </h1>
        </div>
        {demoMode ? (
          <span className="hidden items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-amber-300 sm:flex">
            <FlaskConical className="h-3 w-3" />
            <span className="text-[10px] font-semibold uppercase tracking-widest">Demo</span>
          </span>
        ) : hasLiveFeed ? (
          <span
            className="hidden items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-300 sm:flex"
            title="Displaying source-linked RSS events"
          >
            <span className="live-dot h-2 w-2" />
            <span className="text-[10px] font-semibold uppercase tracking-widest">Source Feed</span>
          </span>
        ) : (
          <span
            className="hidden items-center gap-1.5 rounded-full bg-bg-elevated px-2.5 py-1 text-text-muted sm:flex"
            title="No verified live source-backed events currently loaded"
          >
            <span className="h-2 w-2 rounded-full bg-text-muted/50" />
            <span className="text-[10px] font-semibold uppercase tracking-widest">No Live Feed</span>
          </span>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-1 justify-center px-1 sm:px-2">
        <FilterBar />
      </div>

      {/* Status + explicit Demo toggle */}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <button
          onClick={() => setDemoMode(!demoMode)}
          title={demoMode ? "Exit Demo Mode and return to live feed" : "Preview illustrative static scenarios in Demo Mode"}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
            demoMode
              ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
              : "border-border-subtle bg-bg-card/70 text-text-muted hover:text-text-primary"
          }`}
        >
          <FlaskConical className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{demoMode ? "Exit Demo" : "Demo"}</span>
        </button>

        {activeEnvLayer !== "none" && (
          <span
            className="hidden items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium md:flex"
            style={{ background: `${layer.accent}1a`, color: layer.accent }}
          >
            <layer.Icon className="h-3.5 w-3.5" />
            {layer.label}
          </span>
        )}
        <div className="hidden items-center gap-2 rounded-lg bg-bg-card/70 px-3 py-1.5 md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          <span className="font-mono text-xs font-medium text-text-secondary">
            {demoMode ? "Demo" : sourceBackedCount}{" "}
            <span className="text-text-muted">{demoMode ? "mode" : "verified"}</span>
          </span>
        </div>
      </div>
    </header>
  );
}
