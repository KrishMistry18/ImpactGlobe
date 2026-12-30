"use client";

import { useEffect } from "react";

/**
 * Previously pinged /api/cron/heartbeat every minute in dev.
 * Now a no-op because privileged cron endpoints require CRON_SECRET/ADMIN_SECRET
 * (fail-closed) and must not be called unauthenticated from the browser.
 */
export function useHeartbeat() {
  // Intentionally no browser-triggered privileged cron calls.
}

/**
 * On initial mount, trigger the source-grounded RSS ingestion check once if no
 * live events are present. The server route enforces durable rate limiting,
 * a 30-minute cooldown, and a Firestore single-flight lease.
 */
export function useInitialEventSeed(hasEvents: boolean) {
  useEffect(() => {
    if (!hasEvents) {
      fetch("/api/news/gemini").catch(() => {});
    }
  }, []);
}
