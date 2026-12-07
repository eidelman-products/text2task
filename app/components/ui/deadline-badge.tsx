import {
  dateOnlyToLocalDate,
  formatCalendarDate,
  formatDateOnlyForA11y,
  parseStoredDeadline,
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
  const absolute = formatCalendarDate(deadline, days <= 7 ? "weekday" : "short");
  const relative = days === 1 ? "In 1 day" : `In ${days} days`;
  return { urgency: soon ? "soon" : "later", label: `${relative} · ${absolute}` };
}

export function DeadlineBadge({ deadline, today, completed = false, emptyLabel = "No deadline", showCalendarDate = false }: {
  deadline: string | null;
  today?: DateOnly;
  completed?: boolean;
  emptyLabel?: string;
  showCalendarDate?: boolean;
}) {
  const date = parseStoredDeadline(deadline);
  if (completed) {
    return (
      <span className="tt-deadline">
        Completed{date && <> · <time dateTime={date} title={`Deadline: ${formatDateOnlyForA11y(date)}`}>{formatCalendarDate(date)}</time></>}
      </span>
    );
  }
  if (!date) return <span className="tt-deadline" dir="auto">{deadline?.trim() || emptyLabel}</span>;
  const { urgency, label } = getDeadlineBadge(date, today ?? todayDateOnly());

  return (
    <time
      className="tt-deadline"
      data-urgency={urgency}
      dateTime={date}
      title={formatDateOnlyForA11y(date)}
    >
      {showCalendarDate ? `${label.split(" · ")[0]} · ${formatCalendarDate(date, "full")}` : label}
    </time>
  );
}
