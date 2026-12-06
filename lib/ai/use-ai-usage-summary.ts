"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { aiUsageSummarySchema, type AiUsageSummary } from "./usage-summary";

export function useAiUsageSummary() {
  const [summary, setSummary] = useState<AiUsageSummary | null>(null);
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    return fetch("/api/billing/ai-usage", {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const parsed = aiUsageSummarySchema.safeParse(await response.json());
      if (parsed.success && !controller.signal.aborted) setSummary(parsed.data);
    }).catch(() => {
      // Keep the last known balance when refresh fails.
    });
  }, []);

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active.current?.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  return { summary, refresh };
}
