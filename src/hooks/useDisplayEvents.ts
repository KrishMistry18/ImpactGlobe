"use client";

import { useMemo } from "react";
import { useGlobeStore } from "@/store/useGlobeStore";
import {
  convertQuakeToEvent,
  convertWildfireToEvent,
  convertStormToEvent,
} from "@/lib/utils/events";
import {
  isHeatmapLayer,
  isValidCoord,
  TIME_RANGE_HOURS,
} from "@/lib/constants";
import { SEED_EVENTS } from "@/lib/news/seedData";
import type { GlobeEvent, Filters, ImpactLevel, EventCategory } from "@/store/types";

const MAX_PER_TIER = 5;
const TIERS: ImpactLevel[] = ["Critical", "High", "Medium", "Low"];

/** Static demonstration events — ONLY ever returned when the user enables Demo Mode. */
export function getDemoEvents(): GlobeEvent[] {
  return SEED_EVENTS.map((e, i) => ({
    id: `demo-${i}`,
    headline: e.headline,
    country: e.country,
    lat: e.lat,
    lon: e.lon,
    coordPrecision: "country",
    impactLevel: e.impactLevel as ImpactLevel,
    category: e.category as EventCategory,
    summary: e.summary,
    sentiment: e.sentiment,
    forexImpacts: (e.forexImpacts || []).map((fx) => ({
      pair: fx.pair,
      direction: fx.direction as 1 | -1,
      magnitude: fx.magnitude as "Large" | "Medium" | "Small",
      reasoning: fx.reasoning,
      analysisType: "demo" as const,
    })),
    confidenceScore: 0,
    isMarketMoving: e.impactLevel === "Critical" || e.impactLevel === "High",
    publishedAt: "", // No fake timestamp — demo events are explicitly illustrative
    expiresAt: "",
    provenance: "demo" as const,
    createdBy: "seed-fallback" as const,
  }));
}

/** Apply the active filters (time/category/impact/search) to a list of events. */
function applyFilters(events: GlobeEvent[], filters: Filters, skipTimeFilter = false): GlobeEvent[] {
  let out = events;
  if (!skipTimeFilter) {
    const hours = TIME_RANGE_HOURS[filters.timeRange] ?? 48;
    const cutoff = Date.now() - hours * 3_600_000;
    out = out.filter((e) => {
      const ts = Date.parse(e.publishedAt);
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }

  if (filters.categories.length > 0) {
    out = out.filter((e) => filters.categories.includes(e.category));
  }
  if (filters.impactLevels.length > 0) {
    out = out.filter((e) => filters.impactLevels.includes(e.impactLevel));
  }
  const q = filters.searchQuery.trim().toLowerCase();
  if (q) {
    out = out.filter(
      (e) =>
        e.headline.toLowerCase().includes(q) ||
        e.country.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        (e.publisher ?? "").toLowerCase().includes(q),
    );
  }
  return out;
}

function spreadPick(tier: GlobeEvent[]): GlobeEvent[] {
  if (tier.length <= MAX_PER_TIER) return tier;

  const now = Date.now();
  const windowMs = 47 * 3_600_000;
  const bucketMs = windowMs / MAX_PER_TIER;
  const picked: GlobeEvent[] = [];
  const used = new Set<string>();

  for (let i = 0; i < MAX_PER_TIER; i++) {
    const bucketEnd = now - (MAX_PER_TIER - 1 - i) * bucketMs;
    const bucketStart = bucketEnd - bucketMs;
    const inBucket = tier
      .filter((e) => {
        const t = Date.parse(e.publishedAt);
        return Number.isFinite(t) && t >= bucketStart && t < bucketEnd && !used.has(e.id);
      })
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    if (inBucket.length > 0) {
      picked.push(inBucket[0]);
      used.add(inBucket[0].id);
    }
  }

  if (picked.length < MAX_PER_TIER) {
    const rest = tier
      .filter((e) => !used.has(e.id))
      .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    picked.push(...rest.slice(0, MAX_PER_TIER - picked.length));
  }
  return picked;
}

function jitterColocated(events: GlobeEvent[]): GlobeEvent[] {
  const seen = new Map<string, number>();
  return events.map((e) => {
    const key = `${Math.round(e.lat * 10)},${Math.round(e.lon * 10)}`;
    const idx = seen.get(key) ?? 0;
    seen.set(key, idx + 1);
    if (idx === 0) return e;
    const angle = (idx * 137.5 * Math.PI) / 180;
    const radius = 1.5 + idx * 0.8;
    return {
      ...e,
      lat: e.lat + radius * Math.sin(angle),
      lon: e.lon + radius * Math.cos(angle),
    };
  });
}

export function useDisplayEvents(): GlobeEvent[] {
  const newsEvents = useGlobeStore((s) => s.events);
  const demoMode = useGlobeStore((s) => s.demoMode);
  const activeEnvLayer = useGlobeStore((s) => s.activeEnvLayer);
  const envLayerData = useGlobeStore((s) => s.envLayerData);
  const filters = useGlobeStore((s) => s.filters);

  return useMemo(() => {
    if (isHeatmapLayer(activeEnvLayer)) return [];

    if (activeEnvLayer === "earthquakes") {
      return (envLayerData?.earthquakes ?? []).map(convertQuakeToEvent);
    }
    if (activeEnvLayer === "wildfires") {
      return (envLayerData?.wildfires ?? []).map(convertWildfireToEvent);
    }
    if (activeEnvLayer === "storms") {
      return (envLayerData?.storms ?? []).map(convertStormToEvent);
    }

    const source = demoMode ? getDemoEvents() : newsEvents;
    const valid = applyFilters(source, filters, demoMode).filter((e) =>
      isValidCoord(e.lat, e.lon),
    );
    const chosen = demoMode
      ? TIERS.flatMap((tier) => valid.filter((e) => e.impactLevel === tier).slice(0, MAX_PER_TIER))
      : TIERS.flatMap((tier) => spreadPick(valid.filter((e) => e.impactLevel === tier)));
    return jitterColocated(chosen);
  }, [activeEnvLayer, envLayerData, newsEvents, demoMode, filters]);
}
