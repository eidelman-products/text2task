import { parseDateOnly } from "@/lib/tasks/date-only";
import { parseTimeOnly } from "@/lib/calendar/time-only";
import type {
  CalendarItem,
  CalendarRangeQuery,
  ManualCalendarEventItem,
} from "@/lib/calendar/calendar-types";

/**
 * Client-side fetch + response validation for `GET /api/calendar`.
 *
 * The API route already returns a well-typed `CalendarItem[]`, but the
 * client must never trust arbitrary JSON as that type -- a network
 * intermediary, an old cached response, or a future server change could all
 * hand this function something malformed. Every item is individually
 * narrowed field-by-field; a malformed item is dropped (fail-closed) rather
 * than causing the whole request to fail or an invalid value to render.
 */

export type LoadCalendarRangeClientResult =
  | { ok: true; items: CalendarItem[] }
  | { ok: false; error: string };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function narrowDeadlineItem(raw: Record<string, unknown>): CalendarItem | null {
  const date = parseDateOnly(raw.date);
  if (!date) return null;
  if (!isNonEmptyString(raw.id)) return null;
  if (!isNonEmptyString(raw.title)) return null;
  if (!isNullableString(raw.clientName)) return null;
  if (!isNullableString(raw.status)) return null;
  if (!isNullableString(raw.priority)) return null;
  if (typeof raw.isOverdue !== "boolean") return null;

  const fields = {
    id: raw.id,
    date,
    title: raw.title,
    ...(typeof raw.clientId === "string" ? { clientId: raw.clientId } : {}),
    clientName: raw.clientName,
    status: raw.status,
    priority: raw.priority,
    isOverdue: raw.isOverdue,
  };
  if (raw.kind === "project_deadline" && isNonEmptyString(raw.projectId)) {
    return { ...fields, kind: "project_deadline", projectId: raw.projectId };
  }
  if (raw.kind === "task_deadline" && isNullableString(raw.projectId) &&
    typeof raw.taskId === "number" && Number.isSafeInteger(raw.taskId) && raw.taskId > 0) {
    return { ...fields, kind: "task_deadline", projectId: raw.projectId, taskId: raw.taskId };
  }
  return null;
}

function narrowManualEventItem(raw: Record<string, unknown>): CalendarItem | null {
  const date = parseDateOnly(raw.date);
  if (!date) return null;
  if (!isNonEmptyString(raw.id)) return null;
  if (!isNonEmptyString(raw.title)) return null;
  if (!isNullableString(raw.notes)) return null;
  if (!isNullableString(raw.projectId)) return null;
  if (!isNullableString(raw.customProjectName)) return null;
  if (!isNullableString(raw.projectTitle)) return null;
  if (!isNullableString(raw.clientId)) return null;
  if (!isNullableString(raw.customClientName)) return null;
  if (!isNullableString(raw.clientName)) return null;

  // A null time is a valid all-day event; a non-null time must parse as a
  // real TimeOnly -- an invalid non-null time rejects the whole item rather
  // than silently coercing it to all-day.
  let time = null;
  if (raw.time !== null) {
    const parsedTime = parseTimeOnly(raw.time);
    if (!parsedTime) return null;
    time = parsedTime;
  }

  return {
    kind: "manual_event",
    id: raw.id,
    date,
    time,
    title: raw.title,
    notes: raw.notes,
    projectId: raw.projectId,
    customProjectName: raw.customProjectName,
    projectTitle: raw.projectTitle,
    clientId: raw.clientId,
    customClientName: raw.customClientName,
    clientName: raw.clientName,
  };
}

function narrowCalendarItem(value: unknown): CalendarItem | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;

  if (raw.kind === "project_deadline" || raw.kind === "task_deadline") return narrowDeadlineItem(raw);
  if (raw.kind === "manual_event") return narrowManualEventItem(raw);
  return null;
}

/**
 * Additive export (Phase C, `lib/calendar/mutate-calendar-event.client.ts`):
 * narrows a single, already-`JSON.parse`d value into a `ManualCalendarEventItem`,
 * reusing the exact same field-by-field validation `narrowManualEventItem`
 * already applies to every item in a `GET /api/calendar` response -- not a
 * second, independently-maintained validator. Behavior of the existing
 * private helpers above is unchanged; this only exposes a typed, single-item
 * entry point for POST/PATCH response bodies (which return one `item`, not
 * an `items` array).
 */
export function narrowManualCalendarEventItem(value: unknown): ManualCalendarEventItem | null {
  if (typeof value !== "object" || value === null) return null;
  const item = narrowManualEventItem(value as Record<string, unknown>);
  return item?.kind === "manual_event" ? item : null;
}

/**
 * True for an expected request cancellation (navigating away, superseding
 * one month's request with another, or an explicit unmount). Checks both
 * `DOMException` (the spec-correct shape real browser/Node fetch rejects
 * with) and a plain `Error` with the same `name` (a narrow fallback for
 * fetch polyfills/test environments that don't throw a real `DOMException`
 * instance) -- the same two-branch check this codebase already established
 * in `HomepageLiveDemoClient.tsx`'s own `isAbortError`, reused here for
 * consistency rather than re-derived narrower.
 */
export function isCalendarAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) && error.name === "AbortError"
  );
}

/**
 * Fetches and validates one bounded range of calendar items.
 *
 * `signal` must be an `AbortController`'s signal owned by the caller so
 * navigating away mid-request can cancel it. An expected cancellation
 * resolves to `null` -- it is never thrown/rejected past this function's own
 * boundary. This is a deliberate design choice: converting "the request was
 * cancelled" into a normal resolved value (rather than a rejection the
 * caller must remember to catch-and-ignore) means an aborted request can
 * never surface as an unhandled promise rejection, regardless of how many
 * async layers or promise-chain links sit between here and the caller.
 * Genuine failures (network, malformed response, parse errors) still
 * resolve to `{ ok: false, error }`, entering the normal error UI.
 */
export async function loadCalendarRangeClient(
  range: CalendarRangeQuery,
  signal: AbortSignal
): Promise<LoadCalendarRangeClientResult | null> {
  const params = new URLSearchParams({ start: range.start, end: range.end });

  let response: Response;
  try {
    response = await fetch(`/api/calendar?${params.toString()}`, {
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (isCalendarAbortError(error)) return null;
    return { ok: false, error: "Could not reach the server. Check your connection and try again." };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (isCalendarAbortError(error)) return null;
    return { ok: false, error: "The server returned an unreadable response." };
  }

  if (!response.ok) {
    const error =
      typeof body === "object" && body !== null && isNonEmptyString((body as Record<string, unknown>).error)
        ? (body as Record<string, unknown>).error
        : "Could not load calendar items.";
    return { ok: false, error: error as string };
  }

  if (
    typeof body !== "object" ||
    body === null ||
    (body as Record<string, unknown>).success !== true ||
    !Array.isArray((body as Record<string, unknown>).items)
  ) {
    return { ok: false, error: "The server returned an unexpected response." };
  }

  const items: CalendarItem[] = [];
  for (const rawItem of (body as Record<string, unknown>).items as unknown[]) {
    const item = narrowCalendarItem(rawItem);
    if (item) items.push(item);
  }

  return { ok: true, items };
}
