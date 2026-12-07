"use client";

import { createContext, useContext, useMemo, type ButtonHTMLAttributes, type MouseEvent as ReactMouseEvent } from "react";
import type { CalendarDay, Modifiers } from "@daypicker/react";
import { DayPicker } from "@daypicker/react";
import Link from "next/link";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { getProjectPageHref } from "@/lib/dashboard/workspace-navigation";
import { getCalendarItemUrgency } from "@/lib/calendar/calendar-item-display";
import { dateOnlyToLocalDate, localDateToDateOnly, type DateOnly } from "@/lib/tasks/date-only";
import {
  buildCalendarDayAccessibleLabel,
  type CalendarGridDay,
} from "@/lib/calendar/calendar-item-grouping";
import type { CalendarItem } from "@/lib/calendar/calendar-types";

/*
  Desktop month grid for the Work Calendar. Built directly on DayPicker
  (not the shared single-date `Calendar` primitive -- that component is
  tuned for single-value date-field pickers with dropdown month/year
  navigation, a different job than a read-only item-preview grid whose
  month nav is fully owned by CalendarToolbar).

  DayPicker's own `role="grid"`/`role="gridcell"` markup and roving-tabindex
  keyboard navigation (arrow keys, Home/End, PageUp/PageDown) are preserved
  as-is -- only the DayButton's *content* is overridden (per DayPicker's own
  guidance: override DayButton, not Day, for content-only changes), and only
  the MonthCaption/Nav are hidden since CalendarToolbar already renders the
  single visible Previous/Today/Next + month/year control for this page.
*/

const MAX_VISIBLE_ITEMS_PER_DAY = 3;

export type CalendarMonthGridProps = {
  visibleMonth: DateOnly;
  selectedDate: DateOnly;
  today: DateOnly;
  gridDays: CalendarGridDay[];
  /**
   * `triggerElement` (the exact day `<button>` clicked/activated) is passed
   * alongside the date so a caller opening a trigger-focus-managed popup on
   * selection (WorkCalendarClient's day-detail dialog) can capture it
   * directly from the event, the same reliable pattern already used for
   * Edit -- never inferred from `document.activeElement`, which is only
   * reliably the clicked button in a real browser's own click sequence and
   * is a needless indirection when the element is already in hand.
   * Optional and unused by existing callers/tests, which only ever assert
   * the single-argument `(date) => void` shape.
   */
  onSelectDate: (date: DateOnly, triggerElement?: HTMLElement) => void;
  onMonthChange: (next: DateOnly) => void;
};

/**
 * Carries the per-render-changing pieces (`gridDayByDate`, `onActivate`)
 * that `CalendarDayButton` needs, via Context rather than props/closure.
 * DayPicker's `components.DayButton` must be a component whose IDENTITY
 * never changes across renders -- passing it a fresh arrow function (or
 * even a memoized one whose dependencies legitimately change whenever the
 * calendar's own item data changes, e.g. right after a create/edit/delete)
 * makes DayPicker treat it as "a different day-button component" and tear
 * down + rebuild every day cell's DOM node, including whichever one a
 * caller may have captured as a focus-return trigger a moment earlier
 * (CalendarDayDialog's day-detail popup does exactly this). Context sidesteps
 * this entirely: `dayPickerComponents` below is a true module-level
 * constant, and `CalendarDayButton` simply re-renders in place (via normal
 * React reconciliation, never unmount/remount) when the context value
 * changes.
 */
const CalendarDayButtonContext = createContext<{
  gridDayByDate: Map<DateOnly, CalendarGridDay>;
  today: DateOnly;
  onActivate: (date: DateOnly, triggerElement: HTMLElement) => void;
} | null>(null);

function MonthCaptionHidden() {
  return <></>;
}

const dayPickerComponents = {
  MonthCaption: MonthCaptionHidden,
  DayButton: CalendarDayButton,
};

export function CalendarMonthGrid({
  visibleMonth,
  selectedDate,
  today,
  gridDays,
  onSelectDate,
  onMonthChange,
}: CalendarMonthGridProps) {
  // Memoized on `gridDays`' own identity (the caller -- WorkCalendarClient --
  // now memoizes that array too) so this Map stays referentially stable
  // across renders where the underlying calendar data hasn't changed.
  const gridDayByDate = useMemo(() => new Map(gridDays.map((day) => [day.date, day])), [gridDays]);

  const contextValue = useMemo(
    () => ({ gridDayByDate, today, onActivate: onSelectDate }),
    [gridDayByDate, onSelectDate, today]
  );

  // DayPicker's `selected`/`month`/`today` props are plain `Date` objects,
  // and it treats a new object identity (not just a changed value) as a
  // reason to rebuild its internal day-button DOM nodes -- `dateOnlyToLocalDate`
  // otherwise allocates a fresh `Date` on every single render (even ones
  // wholly unrelated to the calendar itself, e.g. the Add/Edit dialog's own
  // options-loading state settling), which was silently tearing down and
  // recreating every day button on each such render. That was invisible
  // before this redesign (nothing ever captured a day button as a focus-
  // return trigger), but breaks CalendarDayDialog's captured-trigger
  // focus-return: by the time the dialog closes, the originally-clicked
  // button may already be a detached, stale DOM node. Memoizing on the
  // underlying DateOnly *string* keeps the same Date object identity across
  // renders where the value hasn't actually changed.
  const selectedLocalDate = useMemo(() => dateOnlyToLocalDate(selectedDate), [selectedDate]);
  const visibleMonthLocalDate = useMemo(() => dateOnlyToLocalDate(visibleMonth), [visibleMonth]);
  const todayLocalDate = useMemo(() => dateOnlyToLocalDate(today), [today]);

  const dayPickerLabels = useMemo(
    () => ({
      labelDayButton: (date: Date, modifiers: Modifiers) => {
        const dateOnly = localDateToDateOnly(date);
        const gridDay = gridDayByDate.get(dateOnly);
        return buildCalendarDayAccessibleLabel({
          date: dateOnly,
          isToday: Boolean(modifiers.today),
          isSelected: Boolean(modifiers.selected),
          itemCount: gridDay?.items.length ?? 0,
        });
      },
    }),
    [gridDayByDate]
  );

  return (
    <div className="calendar-month-grid-root" role="region" aria-label="Month calendar">
      <CalendarDayButtonContext.Provider value={contextValue}>
        <DayPicker
          mode="single"
          selected={selectedLocalDate}
          onSelect={(day) => {
            if (day) onSelectDate(localDateToDateOnly(day));
          }}
          month={visibleMonthLocalDate}
          onMonthChange={(next) => onMonthChange(localDateToDateOnly(next))}
          today={todayLocalDate}
          hideNavigation
          showOutsideDays
          components={dayPickerComponents}
          labels={dayPickerLabels}
          classNames={{
            weekdays: "calendar-grid-weekdays",
            weekday: "calendar-grid-weekday",
            week: "calendar-grid-week",
            day: "calendar-grid-day",
            day_button: "calendar-grid-day-button",
          }}
          styles={{
            root: {
              margin: 0,
              width: "100%",
              fontFamily: "var(--font-body)",
              color: "var(--tt-ink)",
            },
            months: { display: "block", width: "100%" },
            month: { display: "block", width: "100%" },
            month_grid: { width: "100%", borderCollapse: "collapse", tableLayout: "fixed" },
          }}
        />
      </CalendarDayButtonContext.Provider>
    </div>
  );
}

type CalendarDayButtonProps = {
  day: CalendarDay;
  modifiers: Modifiers;
} & ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * Fires on every real activation (click, or Enter/Space on a focused day
 * button -- both dispatch a native click), regardless of whether the date
 * was already selected. DayPicker's own `onSelect` prop (wired at the
 * DayPicker level) only fires when its internal notion of the selected day
 * actually CHANGES -- clicking the already-selected day (e.g. today, the
 * default on first render) is a no-op from DayPicker's own perspective and
 * never reaches `onSelect` at all. Since "click a day" must always open the
 * day-detail popup (this redesign's whole point), `handleClick` below wraps
 * the button's own onClick instead of relying on `onSelect`, so
 * re-activating the currently-selected day still opens it.
 */
function CalendarDayButton({ day, modifiers, ...buttonProps }: CalendarDayButtonProps) {
  const context = useContext(CalendarDayButtonContext);
  const date = localDateToDateOnly(day.date);
  const items = context?.gridDayByDate.get(date)?.items ?? [];

  function handleClick(event: ReactMouseEvent<HTMLButtonElement>) {
    buttonProps.onClick?.(event);
    context?.onActivate(date, event.currentTarget);
  }

  return (
    <div className="tt-calendar-cell">
      <button {...buttonProps} onClick={handleClick} type="button">
        <span className="calendar-day-number">{day.date.getDate()}</span>
      </button>
      {items.length > 0 && context && (
        <CalendarDayPreviews items={items} today={context.today} onOpen={(trigger) => context.onActivate(date, trigger)} />
      )}
    </div>
  );
}

export function CalendarDayPreviews({ items, today, onOpen }: {
  items: CalendarItem[];
  today: DateOnly;
  onOpen: (trigger: HTMLElement) => void;
}) {
  const hidden = items.length - MAX_VISIBLE_ITEMS_PER_DAY;
  return (
    <div className="calendar-day-previews">
      {items.slice(0, MAX_VISIBLE_ITEMS_PER_DAY).map((item) => {
        const kindLabel = item.kind === "project_deadline" ? "Deadline" : item.kind === "task_deadline" ? "Task" : "Event";
        const urgency = getCalendarItemUrgency(item, today);
        const label = kindLabel + ": " + item.title;
        const contents = <>
          {item.clientName && <ClientAvatar name={item.clientName} clientId={item.clientId} />}
          <span className="calendar-day-preview-text" dir="auto">{label}</span>
        </>;
        const className = "tt-focus tt-interactive-surface calendar-day-preview";
        return item.projectId || item.kind === "task_deadline"
          ? <Link key={item.id} href={getProjectPageHref(item.projectId, item.kind === "task_deadline" ? item.taskId : undefined)}
            className={className} data-urgency={urgency} data-kind={item.kind}
            aria-label={label + ", " + urgencyLabel[urgency]} title={label}>{contents}</Link>
          : <button key={item.id} type="button" className={className} data-urgency={urgency} data-kind={item.kind}
            onClick={(event) => onOpen(event.currentTarget)} title={label}>{contents}</button>;
      })}
      {hidden > 0 && <button type="button" className="calendar-day-preview-more tt-focus"
        onClick={(event) => onOpen(event.currentTarget)}>+{hidden} more</button>}
    </div>
  );
}

const urgencyLabel = {
  overdue: "overdue", soon: "due this week", later: "upcoming", done: "completed", event: "event",
};
