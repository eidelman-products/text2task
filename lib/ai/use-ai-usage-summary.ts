"use client";

import {
  createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";
import { aiUsageSummarySchema, type AiUsageSummary } from "./usage-summary";

async function readAiUsage(signal: AbortSignal): Promise<AiUsageSummary | null> {
  try {
    const response = await fetch("/api/billing/ai-usage", { cache: "no-store", signal });
    if (!response.ok) return null;
    const parsed = aiUsageSummarySchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function useAiUsageState(enabled: boolean) {
  const [summary, setSummary] = useState<AiUsageSummary | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    return readAiUsage(controller.signal).then((nextSummary) => {
      if (controller.signal.aborted) return;
      if (nextSummary) setSummary(nextSummary);
      setHasLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("tt:payment-changed", refresh);
    return () => {
      active.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("tt:payment-changed", refresh);
    };
  }, [enabled, refresh]);

  return { summary, refresh, hasLoaded };
}

const AiUsageContext = createContext<ReturnType<typeof useAiUsageState> | null>(null);

export function AiUsageSummaryProvider({ children }: { children: ReactNode }) {
  const usage = useAiUsageState(true);
  return createElement(AiUsageContext.Provider, { value: usage }, children);
}

export function useAiUsageSummary() {
  const shared = useContext(AiUsageContext);
  const local = useAiUsageState(shared === null);
  return shared ?? local;
}
