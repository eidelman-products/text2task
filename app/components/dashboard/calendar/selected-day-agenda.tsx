import { EmptyState } from "@/app/components/ui/primitives";
import type { CSSProperties, JSX, RefObject } from "react";
import type { DateOnly } from "@/lib/tasks/date-only";
import { formatDateOnlyForA11y } from "@/lib/tasks/date-only";
import type { CalendarItem } from "@/lib/calendar/calendar-types";
import { CalendarAgendaItem, type CalendarAgendaItemEditCallback } from "./calendar-agenda-item";

export { CalendarAgendaItem } from "./calendar-agenda-item";

/**
 * Presentational agenda for one selected calendar day -- the content
 * rendered inside CalendarDayDialog's "day" mode (the premium day-detail
 * popup). `items` arrives already sorted by the caller
 * (`lib/calendar/calendar-item-sort.ts`'s `sortCalendarItemsForDay`) --
 * this component preserves that order exactly and performs no sorting/
 * grouping/derivation of its own. It knows nothing about dialogs,
 * mutations, or fetching -- `onEditEvent` is a plain passthrough to
 * `CalendarAgendaItem`, and there is no `onDeleteEvent` (Delete lives
 * entirely inside CalendarDayDialog's edit mode, i.e. CalendarEventForm).
 *
 * Owns the Work Calendar's single `<h2>` (the selected date heading).
 * `headingRef` + the heading's own `tabIndex={-1}` exist only to support
 * WorkCalendarClient's last-resort focus-return fallback after a mutation
 * removes both the originating trigger and the Add Event button from the
 * DOM -- the heading's own semantics/content/visibility are unchanged, and
 * it is never part of the normal Tab order.
 */
export type SelectedDayAgendaProps = {
  date: DateOnly;
  items: CalendarItem[];
  onEditEvent?: CalendarAgendaItemEditCallback;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  hideHeading?: boolean;
  headingId?: string;
};

export function SelectedDayAgenda({
  date,
  items,
  onEditEvent,
  headingRef,
  hideHeading,
  headingId,
}: SelectedDayAgendaProps): JSX.Element {
  return (
    <section style={sectionStyle}>
      <div aria-live="polite">
        {!hideHeading && <h2 className="tt-heading" id={headingId} ref={headingRef} tabIndex={-1} style={headingStyle}>
          {formatDateOnlyForA11y(date)}
        </h2>}
        <p style={subheadingStyle}>Deadlines and events scheduled for this day.</p>
      </div>

      {items.length === 0 ? (
        <EmptyState title="Nothing scheduled for this day." />
      ) : (
        <ul style={listStyle}>
          {items.map((item) => (
            <CalendarAgendaItem key={item.id} item={item} onEditEvent={onEditEvent} />
          ))}
        </ul>
      )}
    </section>
  );
}

const sectionStyle: CSSProperties = {
  display: "grid",
  gap: 16,
  fontFamily: "var(--font-body), system-ui, sans-serif",
};

const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: 20,
  fontWeight: 700,
  letterSpacing: "-0.02em",
  color: "var(--tt-ink)",
};

const subheadingStyle: CSSProperties = {
  margin: "4px 0 0",
  fontSize: 13,
  fontWeight: 500,
  color: "var(--tt-text-3)",
};

const listStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: 12,
};
