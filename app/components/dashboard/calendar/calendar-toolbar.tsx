"use client";

import { Button } from "@/app/components/ui/primitives";
import { dateOnlyToLocalDate, formatCalendarDate, localDateToDateOnly, type DateOnly } from "@/lib/tasks/date-only";
import { formatMonthYearForDisplay, getNextMonthDate, getPreviousMonthDate } from "@/lib/calendar/calendar-month-navigation";

export function getCalendarWeek(date: DateOnly) {
  const start = dateOnlyToLocalDate(date);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(day.getDate() + index);
    return localDateToDateOnly(day);
  });
}

export type CalendarToolbarProps = {
  visibleMonth: DateOnly;
  view?: "month" | "week";
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
};

export function CalendarToolbar({ visibleMonth, view = "month", onPrevious, onNext, onToday }: CalendarToolbarProps) {
  const week = getCalendarWeek(visibleMonth);
  const currentLabel = view === "month" ? formatMonthYearForDisplay(visibleMonth) :
    formatCalendarDate(week[0]) + " – " + formatCalendarDate(week[6]);
  const previousLabel = view === "month" ? "Previous month, " + formatMonthYearForDisplay(getPreviousMonthDate(visibleMonth)) : "Previous week";
  const nextLabel = view === "month" ? "Next month, " + formatMonthYearForDisplay(getNextMonthDate(visibleMonth)) : "Next week";

  return (
    <div className="tt-calendar-toolbar">
      <h2 className="tt-heading" aria-live="polite">{currentLabel}</h2>
      <div className="tt-calendar-nav">
        <Button variant="secondary" size="sm" onClick={onPrevious} aria-label={previousLabel}>
          <span aria-hidden="true">‹</span>
        </Button>
        <Button variant="secondary" size="sm" onClick={onToday} aria-label="Go to today">Today</Button>
        <Button variant="secondary" size="sm" onClick={onNext} aria-label={nextLabel}>
          <span aria-hidden="true">›</span>
        </Button>
      </div>
    </div>
  );
}
