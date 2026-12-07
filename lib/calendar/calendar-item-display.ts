import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { dateOnlyToLocalDate, type DateOnly } from "@/lib/tasks/date-only";
import { differenceInCalendarDays } from "@/lib/tasks/get-deadline-ui";
import type { CalendarItem } from "./calendar-types";

export function getCalendarItemUrgency(item: CalendarItem, today: DateOnly) {
  if (item.kind === "manual_event") return "event";
  if (normalizeCanonicalTaskStatus(item.status) === "done") return "done";
  const days = differenceInCalendarDays(dateOnlyToLocalDate(item.date), dateOnlyToLocalDate(today));
  if (days < 0) return "overdue";
  return days <= 7 ? "soon" : "later";
}
