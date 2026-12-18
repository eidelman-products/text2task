"use client";

import type { Labels, Matcher } from "@daypicker/react";
import { DayPicker } from "@daypicker/react";

import {
  dateOnlyToLocalDate,
  localDateToDateOnly,
  todayDateOnly,
  type DateOnly,
} from "@/lib/tasks/date-only";

/*
  Thin wrapper around @daypicker/react (react-day-picker v10)'s <DayPicker />.

  DayPicker v10's own single-select mode already provides:
    - a `role="grid"` month grid with `role="gridcell"` days and full
      roving-tabindex arrow-key/Home/End/PageUp/PageDown navigation
      (verified by inspecting node_modules/react-day-picker/dist/esm/DayPicker.js)
    - `autoFocus`, which focuses the selected day's cell (or today's, if
      nothing is selected) on mount -- this satisfies the "focus entry"
      requirement without any custom ref plumbing
    - a built-in visually-hidden `aria-live="polite"` status region that
      announces the month/year caption on every navigation, whether or not
      `captionLayout="dropdown"` is used
    - `captionLayout="dropdown"` renders real native <select> month/year
      dropdowns, which is by itself an efficient far-future/far-past jump
      control -- so no bespoke month/year-select component is built here
      (see the ownership doc comment at the bottom of this file)

  This component's own public boundary is `DateOnly | null` only -- DayPicker's
  `Date`-based selection API never leaks out. Conversions happen only via
  `dateOnlyToLocalDate`/`localDateToDateOnly` from lib/tasks/date-only.ts,
  never via string round-tripping or `.toISOString()`.

  No DayPicker stylesheet is imported anywhere (not even scoped) -- every
  visual is driven by the shared design
  token system, either via DayPicker's `styles` prop (static per-element
  CSSProperties) or the scoped `<style>` tag below (only for :hover/
  :focus-visible/data-attribute states inline styles cannot express, mirroring
  the existing `project-header-editor.tsx` convention).
*/

export type CalendarProps = {
  value: DateOnly | null;
  onSelect: (next: DateOnly | null) => void;
  minDate?: DateOnly;
  maxDate?: DateOnly;
  autoFocus?: boolean;
  id?: string;
  "aria-label"?: string;
  /**
   * Optional controlled visible month, for callers (e.g. the Work Calendar's
   * mobile compact selector) that need the displayed month to follow
   * external state rather than DayPicker's own internal month state.
   * Omitted by every existing caller -- falls back to the original
   * `defaultMonth` (uncontrolled) behavior with zero change.
   */
  month?: DateOnly;
  /** Required alongside `month` -- fires when DayPicker's own nav/keyboard interaction moves the displayed month. */
  onMonthChange?: (next: DateOnly) => void;
  /** Optional passthrough to DayPicker's own `modifiers` prop, e.g. to flag days that have scheduled items. */
  modifiers?: Record<string, Matcher | Matcher[]>;
  /** Optional passthrough to DayPicker's own `modifiersClassNames` prop, paired with `modifiers`. */
  modifiersClassNames?: Record<string, string>;
  /** Optional passthrough to DayPicker's own `labels` prop, e.g. to customize the day button's accessible name. */
  labels?: Partial<Labels>;
  /**
   * Suppresses DayPicker's own Previous/Next navigation buttons (passthrough
   * to DayPicker's `hideNavigation`). Omitted (`false`) by every existing
   * caller -- only a caller that renders its own external navigation
   * (e.g. the Work Calendar's `CalendarCompactSelector`, which sits below
   * the shared `CalendarToolbar`) opts in, to avoid two sets of Previous/Next
   * controls on screen at once.
   */
  hideNavigation?: boolean;
  /**
   * Suppresses DayPicker's own visible month/year caption (and its dropdown
   * selects, when `captionLayout="dropdown"`). Omitted (`false`) by every
   * existing caller. Pairs with `hideNavigation` for a caller that already
   * renders its own external month/year label.
   */
  hideCaption?: boolean;
};

export function Calendar({
  value,
  onSelect,
  minDate,
  maxDate,
  autoFocus = true,
  id,
  "aria-label": ariaLabel,
  month,
  onMonthChange,
  modifiers,
  modifiersClassNames,
  labels,
  hideNavigation = false,
  hideCaption = false,
}: CalendarProps) {
  const today = dateOnlyToLocalDate(todayDateOnly());
  const selected = value ? dateOnlyToLocalDate(value) : undefined;
  const controlledMonth = month ? dateOnlyToLocalDate(month) : undefined;
  const defaultMonth = selected ?? today;

  const startMonth = minDate
    ? firstOfMonth(dateOnlyToLocalDate(minDate))
    : firstOfMonth(addYears(today, -10));

  const endMonth = maxDate
    ? firstOfMonth(dateOnlyToLocalDate(maxDate))
    : firstOfMonth(addYears(today, 20));

  const disabledMatchers: Matcher[] = [];
  if (minDate) {
    disabledMatchers.push({ before: dateOnlyToLocalDate(minDate) });
  }
  if (maxDate) {
    disabledMatchers.push({ after: dateOnlyToLocalDate(maxDate) });
  }

  return (
    <div className="t2t-cal-root" id={id}>
      <style>{calendarCss}</style>

      <DayPicker
        mode="single"
        selected={selected}
        onSelect={(day) => onSelect(day ? localDateToDateOnly(day) : null)}
        month={controlledMonth}
        defaultMonth={controlledMonth ? undefined : defaultMonth}
        onMonthChange={
          onMonthChange ? (next) => onMonthChange(localDateToDateOnly(next)) : undefined
        }
        today={today}
        startMonth={startMonth}
        endMonth={endMonth}
        captionLayout="dropdown"
        showOutsideDays
        autoFocus={autoFocus}
        disabled={disabledMatchers.length ? disabledMatchers : undefined}
        modifiers={modifiers}
        modifiersClassNames={modifiersClassNames}
        labels={labels}
        hideNavigation={hideNavigation}
        components={hideCaption ? { MonthCaption: () => <></> } : undefined}
        aria-label={ariaLabel}
        classNames={{
          day: "t2t-cal-day",
          day_button: "t2t-cal-day-button",
          button_previous: "t2t-cal-nav-btn",
          button_next: "t2t-cal-nav-btn",
          dropdown: "t2t-cal-dropdown",
          chevron: "t2t-cal-chevron",
          month_grid: "t2t-cal-grid",
        }}
        styles={{
          root: {
            margin: 0,
            fontFamily: "var(--font-body), system-ui, sans-serif",
            color: "var(--tt-ink)",
          },
          months: { position: "relative" },
          // Native selects already display the current month and year.
          caption_label: { display: "none" },
          month: { display: "flex", flexDirection: "column", gap: 8 },
          month_caption: {
            display: "flex",
            alignItems: "center",
            height: 36,
          },
          dropdowns: {
            display: "flex",
            alignItems: "center",
            gap: 8,
          },
          nav: {
            position: "absolute",
            insetInlineEnd: 0,
            top: 1,
            display: "flex",
            alignItems: "center",
            gap: 4,
          },
          month_grid: {
            borderCollapse: "collapse",
            marginTop: 8,
          },
          weekdays: { display: "table-row" },
          weekday: {
            color: "var(--tt-text-3)",
            fontSize: 12,
            fontWeight: 700,
            paddingBottom: 8,
          },
          week: { display: "table-row" },
          day: {
            textAlign: "center",
            padding: 2,
          },
        }}
      />
    </div>
  );
}

function firstOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1, 12, 0, 0, 0);
}

function addYears(date: Date, years: number): Date {
  const next = new Date(date.getTime());
  next.setFullYear(date.getFullYear() + years);
  return next;
}

const calendarCss = `
  .t2t-cal-day-button {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-inline: auto;
    width: min(44px, (100vw - 110px) / 7);
    height: 44px;
    min-width: 0;
    min-height: 44px;
    border-radius: var(--tt-radius-button);
    border: 2px solid transparent;
    background: transparent;
    color: inherit;
    font-family: var(--font-body), system-ui, sans-serif;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .t2t-cal-day-button:disabled {
    cursor: not-allowed;
  }

  .t2t-cal-day-button:hover:not(:disabled) {
    background: var(--tt-brand-soft);
  }

  .t2t-cal-day-button:focus-visible {
    outline: 3px solid var(--tt-brand-on-soft);
    outline-offset: 2px;
  }

  .t2t-cal-day[data-today="true"] .t2t-cal-day-button {
    border-color: var(--tt-brand-solid);
    font-weight: 700;
  }

  .t2t-cal-day[data-selected="true"] .t2t-cal-day-button {
    background: var(--tt-brand-solid);
    border-color: transparent;
    color: var(--tt-surface);
  }

  .t2t-cal-day[data-selected="true"][data-today="true"] .t2t-cal-day-button {
    border-color: var(--tt-surface);
  }

  .t2t-cal-day[data-selected="true"] .t2t-cal-day-button:hover { background: var(--tt-brand-hover); }

  .t2t-cal-day[data-outside="true"]:not([data-selected="true"]) .t2t-cal-day-button {
    color: var(--tt-text-3);
  }

  .t2t-cal-day[data-disabled="true"] .t2t-cal-day-button {
    color: var(--tt-text-3);
    opacity: 0.42;
  }

  .t2t-cal-nav-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: var(--tt-radius-button);
    border: 1px solid var(--tt-divider);
    background: var(--tt-surface);
    color: var(--tt-text-2);
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease;
  }

  .t2t-cal-nav-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .t2t-cal-nav-btn:hover:not(:disabled) {
    background: var(--tt-divider);
    border-color: var(--tt-border);
  }

  .t2t-cal-nav-btn:focus-visible {
    outline: 3px solid var(--tt-brand-on-soft);
    outline-offset: 2px;
  }

  .t2t-cal-chevron {
    fill: currentColor;
  }

  .t2t-cal-dropdown {
    border: 1px solid var(--tt-border);
    border-radius: var(--tt-radius-button);
    background: var(--tt-surface);
    color: var(--tt-ink);
    font-family: var(--font-body), system-ui, sans-serif;
    font-size: 13px;
    font-weight: 500;
    height: 34px;
    padding: 4px 6px;
    cursor: pointer;
  }

  .t2t-cal-dropdown:hover {
    border-color: var(--tt-brand-solid);
  }

  .t2t-cal-dropdown:focus-visible {
    outline: 3px solid var(--tt-brand-on-soft);
    outline-offset: 2px;
  }
`;

/*
  Ownership note (per docs/TEXT2TASK_DATE_PICKER_MAPPING.md §8/§9): a separate
  `month-year-select.tsx` was NOT created. DayPicker v10's own
  `captionLayout="dropdown"` renders real native <select> elements for month
  and year (verified in node_modules/react-day-picker/dist/esm/DayPicker.js),
  which already satisfies the "efficient navigation to dates far in the future
  or past" requirement without a bespoke component. `startMonth`/`endMonth`
  above are computed from `minDate`/`maxDate` when supplied, else default to
  10 years back / 20 years forward from today, comfortably covering
  multi-year-out deadlines.
*/
