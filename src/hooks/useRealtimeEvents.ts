"use client";

import { useEffect } from "react";
import { db } from "@/lib/firebase/client";
import { collection, query, where, orderBy, limit, onSnapshot } from "firebase/firestore";
import { useGlobeStore } from "@/store/useGlobeStore";
import type { EventProvenance, GlobeEvent } from "@/store/types";

export function useRealtimeEvents() {
  const setEvents = useGlobeStore((s) => s.setEvents);

  useEffect(() => {
    const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

    const eventsQuery = query(
      collection(db, "events"),
      where("published_at", ">=", since),
      orderBy("published_at", "desc"),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      eventsQuery,
      (snapshot) => {
        const mapped = snapshot.docs
          .map((doc) => mapRow({ id: doc.id, ...(doc.data() as Record<string, unknown>) }))
          // Integrity guarantee: NEVER allow static seed/demo events into the live feed.
          .filter((ev) => ev.createdBy !== "seed-fallback" && ev.provenance !== "demo");
        setEvents(mapped);
      },
      (error) => {
        console.error("[Realtime] fetch error:", error.message);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [setEvents]);
}

function normalizeConfidence(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n <= 1 ? Math.round(n * 100) : Math.min(100, Math.round(n));
}

function mapRow(row: Record<string, unknown>): GlobeEvent {
  const createdBy = String(row.created_by || "manual") as GlobeEvent["createdBy"];
  const sourceUrl =
    typeof row.source_url === "string" && /^https?:\/\//i.test(row.source_url)
      ? row.source_url
      : undefined;

  const provenance: EventProvenance =
    typeof row.provenance === "string"
      ? (row.provenance as EventProvenance)
      : createdBy === "seed-fallback"
        ? "demo"
        : createdBy === "rss-ai"
          ? "source-ai"
          : createdBy === "rss-direct"
            ? "source-rss"
            : sourceUrl
              ? "source-rss"
              : "legacy-ai";

  return {
    id: String(row.id || ""),
    headline: String(row.headline || ""),
    country: String(row.country || "Unknown"),
    lat: Number(row.lat),
    lon: Number(row.lon),
    coordPrecision:
      row.coord_precision === "country" ||
      row.coord_precision === "ai-approx" ||
      row.coord_precision === "exact"
        ? row.coord_precision
        : undefined,
    impactLevel: row.impact_level as GlobeEvent["impactLevel"],
    category: row.category as GlobeEvent["category"],
    summary: String(row.summary || ""),
    sentiment: String(row.sentiment || ""),
    forexImpacts: Array.isArray(row.forex_impacts)
      ? (row.forex_impacts as GlobeEvent["forexImpacts"])
      : [],
    confidenceScore: normalizeConfidence(row.confidence_score),
    isMarketMoving: Boolean(row.is_market_moving),
    publishedAt: String(row.published_at || ""),
    ingestedAt: typeof row.ingested_at === "string" ? row.ingested_at : undefined,
    expiresAt: String(row.expires_at || ""),
    sourceUrl,
    publisher: typeof row.publisher === "string" ? row.publisher : undefined,
    provenance,
    createdBy,
  };
}
