"use client";

import { useState } from "react";
import { PanelRightOpen, PanelRightClose } from "lucide-react";
import { useGlobeStore } from "@/store/useGlobeStore";
import { NewsInsightPanel } from "@/components/ui/NewsInsightPanel";
import { ForexPanel } from "@/components/ui/ForexPanel";
import { EnvDataPanel } from "@/components/ui/EnvDataPanel";

type Tab = "events" | "markets";

/**
 * Right-hand intelligence rail.
 * - Desktop (md+): fixed 340px panel matching original layout.
 * - Mobile (<md): collapsible drawer so the globe/map stays unobstructed.
 */
export function RightRail() {
  const activeEnvLayer = useGlobeStore((s) => s.activeEnvLayer);
  const [tab, setTab] = useState<Tab>("events");
  const [mobileOpen, setMobileOpen] = useState(false);

  const showEnv = activeEnvLayer !== "none";

  return (
    <>
      {/* Mobile toggle button */}
      <button
        onClick={() => setMobileOpen((v) => !v)}
        aria-label={mobileOpen ? "Close intelligence panel" : "Open intelligence panel"}
        className="glass fixed right-3 top-[4.5rem] z-40 flex items-center gap-1.5 rounded-xl border border-border-default px-3 py-2 text-xs font-semibold text-text-primary shadow-xl md:hidden"
      >
        {mobileOpen ? (
          <>
            <PanelRightClose className="h-4 w-4 text-accent" />
            Hide
          </>
        ) : (
          <>
            <PanelRightOpen className="h-4 w-4 text-accent" />
            Panel
          </>
        )}
      </button>

      <aside
        className={`panel fixed right-0 top-14 z-30 flex h-[calc(100vh-3.5rem)] w-[min(340px,92vw)] flex-col border-l border-border-subtle transition-transform duration-200 md:translate-x-0 md:w-[340px] ${
          mobileOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        {showEnv ? (
          <EnvDataPanel />
        ) : (
          <>
            <div className="flex shrink-0 gap-1 border-b border-border-subtle p-2">
              {(["events", "markets"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold uppercase tracking-wider transition-colors ${
                    tab === t
                      ? "bg-bg-elevated text-text-primary"
                      : "text-text-muted hover:text-text-secondary"
                  }`}
                >
                  {t === "events" ? "Events" : "Markets"}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {tab === "events" ? <NewsInsightPanel /> : <ForexPanel />}
            </div>
          </>
        )}
      </aside>
    </>
  );
}
