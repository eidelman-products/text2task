import {
  dateOnlyToLocalDate,
  formatDateOnlyForA11y,
  parseDateOnly,
  todayDateOnly,
  type DateOnly,
} from "@/lib/tasks/date-only";
import { differenceInCalendarDays } from "@/lib/tasks/get-deadline-ui";

export function getDeadlineBadge(deadline: DateOnly, today: DateOnly) {
  const date = dateOnlyToLocalDate(deadline);
  const days = differenceInCalendarDays(date, dateOnlyToLocalDate(today));
  if (days < 0) return { urgency: "overdue", label: `${-days} ${days === -1 ? "day" : "days"} overdue` };
  if (days === 0) return { urgency: "today", label: "Due today" };

  const soon = days <= 3;
  const absolute = new Intl.DateTimeFormat("en-US", days <= 7
    ? { weekday: "short" }
    : { month: "short", day: "numeric" }
  ).format(date);
  const relative = days === 1 ? "In 1 day" : `In ${days} days`;
  return { urgency: soon ? "soon" : "later", label: `${relative} · ${absolute}` };
}

export function DeadlineBadge({ deadline, today }: { deadline: string | null; today?: DateOnly }) {
  const date = parseDateOnly(deadline);
  if (!date) return <span className="tt-deadline" dir="auto">{deadline?.trim() || "No deadline"}</span>;
  const { urgency, label } = getDeadlineBadge(date, today ?? todayDateOnly());

  return (
    <time
      className="tt-deadline"
      data-urgency={urgency}
      dateTime={date}
      title={formatDateOnlyForA11y(date)}
    >
      {label}
    </time>
  );
}
