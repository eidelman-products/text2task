import { useEffect, useState, type ReactNode } from "react";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import type { TodayData } from "@/lib/dashboard/today-data";

const paths = {
  overdue: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5m0 4h.01" /></>,
  upcoming: <><rect x="4" y="6" width="16" height="15" rx="2" /><path d="M8 3v5m8-5v5M4 11h16m-11 5h6" /></>,
  waiting: <path d="M20 15a2 2 0 0 1-2 2H9l-5 4v-6a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2zM8 9h7m-7 4h4" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
  analysis: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Zm6 11v6m-3-3h6M5 3v4M3 5h4" />,
  done: <path d="m5 12 4 4L19 6" />,
  edit: <><path d="m14 5 5 5m-1-6 2 2a2 2 0 0 1 0 3L10 19l-6 1 1-6L15 4a2 2 0 0 1 3 0Z" /></>,
  created: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M12 8v8m-4-4h8" /></>,
} satisfies Record<string, ReactNode>;

export function TodayIcon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function AnimatedCount({ value }: { value: number }) {
  const [initial] = useState(value);
  const [frame, setFrame] = useState<number | null>(() =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === false ? 0 : null);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!reduced || reduced.matches || initial === 0) return;
    let request: number;
    let began: number | undefined;
    function tick(time: number) {
      began ??= time;
      const fraction = Math.min((time - began) / 220, 1);
      setFrame(fraction === 1 ? null : Math.round(initial * (1 - (1 - fraction) ** 2)));
      if (fraction < 1) request = requestAnimationFrame(tick);
    }
    function stopForReducedMotion(event: MediaQueryListEvent) {
      if (!event.matches) return;
      cancelAnimationFrame(request);
      setFrame(null);
    }
    request = requestAnimationFrame(tick);
    reduced.addEventListener("change", stopForReducedMotion);
    return () => {
      cancelAnimationFrame(request);
      reduced.removeEventListener("change", stopForReducedMotion);
    };
  }, [initial]);

  return <><span aria-hidden="true">{value === initial ? frame ?? value : value}</span><span className="sr-only">{value}</span></>;
}

export function activityIcon(event: NonNullable<TodayData["activity"]>[number]) {
  if (event.event_type === "ai_update_analyzed") return "analysis";
  if (normalizeCanonicalTaskStatus(event.next_status) === "done") return "done";
  return event.event_type === "project_created" || event.event_type === "subtask_added" ? "created" : "edit";
}

const activityStamp = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short" });

export function activityTime(value: string, now = Date.now()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { label: "Recently", title: undefined };
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  const label = hours >= 24 ? Math.floor(hours / 24) + "d ago"
    : hours >= 1 ? hours + "h ago" : minutes > 0 ? minutes + "m ago" : "Just now";
  return { label, title: activityStamp.format(date) };
}
