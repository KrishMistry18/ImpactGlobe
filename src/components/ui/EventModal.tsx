"use client";

import { useGlobeStore } from "@/store/useGlobeStore";
import { ImpactBadge } from "./ImpactBadge";
import { CategoryBadge } from "./CategoryBadge";
import { formatDistanceToNow } from "date-fns";
import { X, ExternalLink, TrendingUp, TrendingDown, MapPin, ShieldCheck, AlertTriangle } from "lucide-react";

function formatTimestamp(iso: string | undefined): string {
  if (!iso) return "Not applicable (demo)";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Unknown";
  return `${new Date(ms).toUTCString()} (${formatDistanceToNow(new Date(ms), { addSuffix: true })})`;
}

export function EventModal() {
  const selectedEvent = useGlobeStore((s) => s.selectedEvent);
  const setSelectedEvent = useGlobeStore((s) => s.setSelectedEvent);

  if (!selectedEvent) return null;

  const handleClose = () => setSelectedEvent(null);
  const isDemo = selectedEvent.provenance === "demo" || selectedEvent.createdBy === "seed-fallback";
  const isSourceAi = selectedEvent.provenance === "source-ai" && Boolean(selectedEvent.sourceUrl);
  const isSourceRss = Boolean(selectedEvent.sourceUrl) && !isDemo && !isSourceAi;

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm animate-fade-in"
        onClick={handleClose}
      />

      <div className="fixed left-1/2 top-1/2 z-50 w-full max-w-3xl -translate-x-1/2 -translate-y-1/2 animate-slide-in">
        <div className="mx-4 max-h-[90vh] overflow-y-auto rounded-xl border border-border-default bg-bg-surface shadow-2xl">
          {/* Header */}
          <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border-subtle bg-bg-surface/95 p-5 backdrop-blur-sm sm:p-6">
            <div className="flex-1">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <ImpactBadge level={selectedEvent.impactLevel} size="md" />
                <CategoryBadge category={selectedEvent.category} size="md" />
                {isDemo ? (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
                    Demo Data — Not Real-Time News
                  </span>
                ) : selectedEvent.provenance === "manual" || selectedEvent.createdBy === "manual" ? (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
                    Manual Submission (Unverified)
                  </span>
                ) : isSourceAi ? (
                  <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 text-xs font-medium text-sky-300">
                    Source-Linked + AI Summary (Unverified)
                  </span>
                ) : isSourceRss ? (
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">
                    Source-Linked Feed (Not Fact-Checked)
                  </span>
                ) : (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
                    Unverified Legacy Entry
                  </span>
                )}
              </div>
              <h2 className="font-display text-xl font-bold leading-tight text-text-primary sm:text-2xl">
                {selectedEvent.headline}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted sm:text-sm">
                <span className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" /> {selectedEvent.country}
                  {selectedEvent.coordPrecision === "country" && (
                    <span className="text-[10px] text-text-muted/70">(country approx.)</span>
                  )}
                </span>
                {selectedEvent.publisher && (
                  <>
                    <span>•</span>
                    <span className="text-text-secondary">{selectedEvent.publisher}</span>
                  </>
                )}
                {!isDemo && selectedEvent.publishedAt && (
                  <>
                    <span>•</span>
                    <span>
                      {formatDistanceToNow(new Date(selectedEvent.publishedAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </>
                )}
              </div>
            </div>
            <button
              onClick={handleClose}
              aria-label="Close modal"
              className="rounded-lg p-2 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Content */}
          <div className="p-5 sm:p-6">
            {isDemo && (
              <div className="mb-5 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  This is an illustrative static scenario from Demo Mode. It is not a live news report.
                </span>
              </div>
            )}

            {/* Provenance Box */}
            <section className="mb-6 rounded-lg border border-border-subtle bg-bg-card/60 p-3.5 text-xs">
              <div className="mb-2 flex items-center gap-1.5 font-semibold uppercase tracking-wide text-text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                Provenance & Timestamps
              </div>
              <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <div>
                  <dt className="text-text-muted">Publisher</dt>
                  <dd className="text-text-secondary">{selectedEvent.publisher || (isDemo ? "ImpactGlobe Demo Set" : "Unspecified")}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Source URL</dt>
                  <dd className="truncate">
                    {selectedEvent.sourceUrl ? (
                      <a
                        href={selectedEvent.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-accent hover:underline"
                      >
                        Open original article <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-amber-300">No linked source</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Published</dt>
                  <dd className="text-text-secondary">{formatTimestamp(selectedEvent.publishedAt)}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Ingested</dt>
                  <dd className="text-text-secondary">{formatTimestamp(selectedEvent.ingestedAt)}</dd>
                </div>
              </dl>
            </section>

            {/* Summary */}
            <section className="mb-6">
              <h3 className="mb-2 font-display text-sm font-semibold uppercase tracking-wide text-text-muted">
                {isSourceAi ? "AI Summary (Grounded in Source)" : "Summary"}
              </h3>
              <p className="leading-relaxed text-text-secondary">
                {selectedEvent.summary}
              </p>
            </section>

            {/* Sentiment */}
            <section className="mb-6">
              <h3 className="mb-2 font-display text-sm font-semibold uppercase tracking-wide text-text-muted">
                Market Tone Assessment
              </h3>
              <p className="leading-relaxed text-text-secondary">
                {selectedEvent.sentiment}
              </p>
            </section>

            {/* Qualitative Forex Implications */}
            {selectedEvent.forexImpacts.length > 0 && (
              <section className="mb-2">
                <h3 className="mb-1 font-display text-sm font-semibold uppercase tracking-wide text-text-muted">
                  Qualitative Forex Implications (Unverified Analysis)
                </h3>
                <p className="mb-3 text-xs text-text-muted">
                  Directional commentary only — not observed price movements or investment advice.
                </p>
                <div className="space-y-3">
                  {selectedEvent.forexImpacts.map((impact, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-border-subtle bg-bg-card p-4"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-lg font-bold text-text-primary">
                            {impact.pair}
                          </span>
                          {impact.direction === 1 ? (
                            <TrendingUp className="h-5 w-5 text-impact-medium" />
                          ) : (
                            <TrendingDown className="h-5 w-5 text-impact-critical" />
                          )}
                          <span className="text-xs font-medium text-text-muted">
                            {impact.direction === 1 ? "Potential upside bias" : "Potential downside bias"}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-medium ${
                            impact.magnitude === "Large"
                              ? "bg-impact-critical/10 text-impact-critical"
                              : impact.magnitude === "Medium"
                                ? "bg-impact-high/10 text-impact-high"
                                : "bg-impact-low/10 text-impact-low"
                          }`}
                        >
                          {impact.magnitude} sensitivity
                        </span>
                      </div>
                      <p className="text-sm leading-relaxed text-text-secondary">
                        {impact.reasoning}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
