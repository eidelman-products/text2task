import { useEffect, useState } from "react";
import { formatCalendarDate, parseDateOnly, parseStoredDeadline } from "@/lib/tasks/date-only";
import { shareLinkSummaryResponseSchema, type ShareLinkSummaryEntry } from "@/lib/share/share-contracts";
import { fetchProjectUpdateHistory } from "../tasks/project-updates/use-project-update-history";
import type { JsonRecord, ProjectTimelineEventRecord } from "../tasks/project-updates/project-update-types";

const activityDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function formatProjectActivityDate(date: string) {
  const day = parseDateOnly(date);
  if (day) return formatCalendarDate(day);
  const instant = new Date(date);
  return Number.isFinite(instant.getTime()) ? activityDate.format(instant) : "";
}

function getHintDate(value: JsonRecord | null | undefined) {
  for (const key of ["deadline_date", "deadline_text", "deadline", "value"]) {
    const field = value?.[key];
    const date = parseStoredDeadline(field);
    if (date) return date;
  }
  return null;
}

export function getDeadlineChange(event: ProjectTimelineEventRecord) {
  const before = getHintDate(event.old_value);
  const after = getHintDate(event.new_value);
  if (!before || !after || before === after) return null;
  return `${formatCalendarDate(before)} → ${formatCalendarDate(after)}`;
}

export function getTaskUpdateHints(taskId: number, events: ProjectTimelineEventRecord[]) {
  const updates = events.filter((event) => event.target_task_id === taskId && event.source_update_id &&
    (event.event_type === "subtask_added" || event.event_type === "subtask_updated" || event.event_type === "deadline_updated"));
  return { fromClientUpdate: updates.some(({ event_type }) => event_type === "subtask_added"),
    deadlineChange: updates.map(getDeadlineChange).find(Boolean) };
}

export function getUndoneProjectUpdateIds(events: ProjectTimelineEventRecord[]) {
  return new Set(events.flatMap((event) =>
    event.event_type === "manual_edit" && event.event_title === "Client update undone" && event.source_update_id
      ? [event.source_update_id] : []));
}

type LoadState<T> = { value: T; error: boolean } | null;

export function useProjectActivity(projectId: string | null, revision: number) {
  const [state, setState] = useState<{
    projectId: string;
    revision: number;
    value: ProjectTimelineEventRecord[];
    error: boolean;
  } | null>(null);

  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    void fetchProjectUpdateHistory(projectId, controller.signal).then(
      ({ events }) => { if (!controller.signal.aborted) setState({ projectId, revision, value: events, error: false }); },
      () => { if (!controller.signal.aborted) setState({ projectId, revision, value: [], error: true }); },
    );
    return () => controller.abort();
  }, [projectId, revision]);

  return state?.projectId === projectId && state.revision === revision ? state : null;
}

export function useProjectShareSummary(projectId: string | null, enabled: boolean, panelOpen: boolean) {
  const [state, setState] = useState<(NonNullable<LoadState<ShareLinkSummaryEntry | null>> & { projectId: string }) | null>(null);

  useEffect(() => {
    if (!projectId || !enabled || panelOpen) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(`/api/share-links/summary?projectIds=${encodeURIComponent(projectId)}`, {
          signal: controller.signal, cache: "no-store",
        });
        const parsed = shareLinkSummaryResponseSchema.safeParse(await response.json());
        if (!response.ok || !parsed.success || !parsed.data.ok || !parsed.data.data[projectId]) {
          throw new Error("Could not load the client link status.");
        }
        if (!controller.signal.aborted) setState({ projectId, value: parsed.data.data[projectId], error: false });
      } catch {
        if (!controller.signal.aborted) setState({ projectId, value: null, error: true });
      }
    };
    void load();
    return () => controller.abort();
  }, [projectId, enabled, panelOpen]);

  return state?.projectId === projectId ? state : null;
}
