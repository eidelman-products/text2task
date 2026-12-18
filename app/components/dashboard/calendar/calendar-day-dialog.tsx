"use client";

import { useRef, useState, type RefObject } from "react";

import type {
  CalendarClientOption,
  CalendarItem,
  CalendarProjectOption,
  ManualCalendarEventItem,
} from "@/lib/calendar/calendar-types";
import type { DateOnly } from "@/lib/tasks/date-only";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";
import { formatDateOnlyForA11y } from "@/lib/tasks/date-only";
import { CalendarEventForm, type CalendarEventFormMode } from "./calendar-event-form";
import { SelectedDayAgenda } from "./selected-day-agenda";

export type CalendarDialogMode =
  | { mode: "day"; date: DateOnly }
  | { mode: "create"; defaultDate: DateOnly }
  | { mode: "edit"; event: ManualCalendarEventItem };

export type CalendarDayDialogSharedProps = {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  /** The currently selected day's items. Read only in "day" mode. */
  items: CalendarItem[];
  onClose: () => void;
  onSaved: (item: ManualCalendarEventItem) => void;
  onDeleted: (itemId: string) => void;
  onEditFromDay: (item: ManualCalendarEventItem) => void;
  onCreateFromDay: (date: DateOnly) => void;
  projectOptions: CalendarProjectOption[];
  clientOptions: CalendarClientOption[];
  projectsTruncated: boolean;
  clientsTruncated: boolean;
  optionsLoading: boolean;
  optionsError: string | null;
  onRetryOptions: () => void;
};

export type CalendarDayDialogProps = CalendarDialogMode & CalendarDayDialogSharedProps;

export function CalendarDayDialog(props: CalendarDayDialogProps) {
  const {
    open,
    triggerRef,
    items,
    onClose,
    onSaved,
    onDeleted,
    onEditFromDay,
    onCreateFromDay,
    projectOptions,
    clientOptions,
    projectsTruncated,
    clientsTruncated,
    optionsLoading,
    optionsError,
    onRetryOptions,
  } = props;

  const titleInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [deleteConfirmPending, setDeleteConfirmPending] = useState(false);

  // Defensive reset on a fresh open -- see AddEditCalendarEventDialog's
  // original comment (this is the same pattern, unchanged): adjusted during
  // render, not in an effect, so no stale-state frame is ever visible.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setBusy(false);
      setDeleteConfirmPending(false);
    }
  }

  function handleRequestClose() {
    if (deleteConfirmPending) {
      setDeleteConfirmPending(false);
      return;
    }
    onClose();
  }

  const content =
    props.mode === "day" ? (
      <SelectedDayAgenda hideHeading
        date={props.date}
        items={items}
        onEditEvent={(item) => onEditFromDay(item)}
      />
    ) : (
      <CalendarEventForm
        {...(props.mode === "create"
          ? ({ mode: "create", defaultDate: props.defaultDate } satisfies CalendarEventFormMode)
          : ({ mode: "edit", event: props.event } satisfies CalendarEventFormMode))}
        titleInputRef={titleInputRef}
        onSaved={onSaved}
        onDeleted={onDeleted}
        onClose={onClose}
        projectOptions={projectOptions}
        clientOptions={clientOptions}
        projectsTruncated={projectsTruncated}
        clientsTruncated={clientsTruncated}
        optionsLoading={optionsLoading}
        optionsError={optionsError}
        onRetryOptions={onRetryOptions}
        busy={busy}
        onBusyChange={setBusy}
        deleteConfirmPending={deleteConfirmPending}
        onDeleteConfirmPendingChange={setDeleteConfirmPending}
      />
    );

  return (
    <Dialog
      className="tt-calendar-dialog tt-phone-sheet"
      open={open}
      title={props.mode === "day" ? formatDateOnlyForA11y(props.date) : props.mode === "edit" ? "Edit event" : "Add event"}
      onClose={handleRequestClose}
      triggerRef={triggerRef}
      initialFocusRef={props.mode === "day" ? undefined : titleInputRef}
      closeDisabled={busy}
      footer={props.mode === "day" ? (
        <Button onClick={() => onCreateFromDay(props.date)}>+ Add event</Button>
      ) : undefined}
    >
      {content}
    </Dialog>
  );
}
