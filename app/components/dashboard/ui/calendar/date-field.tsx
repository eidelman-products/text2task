"use client";

import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import {
  formatDateOnlyForA11y,
  formatDateOnlyForDisplay,
  todayDateOnly,
  type DateOnly,
} from "@/lib/tasks/date-only";
import { visuallyHidden } from "../styles";
import { Calendar } from "./calendar";
import { DatePickerPopover } from "./date-picker-popover";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";

/*
  The generic, reusable, persistence-agnostic date field described in
  docs/TEXT2TASK_DATE_PICKER_MAPPING.md §8/§9. This component imports nothing
  from `fetch`, Supabase, any project/task domain type, any API route path, or
  `dashboard-client.tsx` -- it is a pure UI primitive over `DateOnly | null`.

  Explicit-commit model: selecting a day, clicking Today, or clicking Clear
  calls `onChange` exactly once and closes the popover. Escape or
  click-outside never call `onChange` -- see `commit`/`closePicker` below,
  which are two entirely separate code paths so this can't regress silently.
*/

export type DateFieldProps = {
  value: DateOnly | null;
  onChange: (next: DateOnly | null) => void;
  disabled?: boolean;
  loading?: boolean;
  clearable?: boolean; // default true
  placeholder?: string;
  label: string; // required, for accessibility -- no icon-only fields
  minDate?: DateOnly;
  maxDate?: DateOnly;
  todayLabel?: string; // default "Today"
  clearLabel?: string; // default "Clear"
  id?: string;
  "aria-describedby"?: string;
  designSystem?: boolean;
};

export function DesignDateDialog({ open, label, value, onClose, onChange, minDate, maxDate,
  clearable = true, todayLabel = "Today", clearLabel = "Clear" }: Pick<DateFieldProps,
    "label" | "value" | "onChange" | "minDate" | "maxDate" | "clearable" | "todayLabel" | "clearLabel"> & {
  open: boolean;
  onClose: () => void;
}) {
  return <Dialog open={open} title={label} onClose={onClose}
    footer={<>
      {clearable && <Button variant="text" onClick={() => onChange(null)}>{clearLabel}</Button>}
      <Button variant="secondary" onClick={() => onChange(todayDateOnly())}>{todayLabel}</Button>
    </>}>
    <Calendar value={value} onSelect={onChange} minDate={minDate} maxDate={maxDate} />
  </Dialog>;
}

export function DateField({
  value,
  onChange,
  disabled = false,
  loading = false,
  clearable = true,
  placeholder = "Set a date",
  label,
  minDate,
  maxDate,
  todayLabel = "Today",
  clearLabel = "Clear",
  id,
  "aria-describedby": ariaDescribedBy,
  designSystem = false,
}: DateFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const triggerId = `${fieldId}-trigger`;

  const [isOpen, setIsOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [dialogHost, setDialogHost] = useState<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const isInteractive = !disabled && !loading;

  function openPicker() {
    if (!isInteractive) return;
    setDialogHost(triggerRef.current?.closest("dialog") ?? null);
    setIsOpen(true);
  }

  function closePicker() {
    setIsOpen(false);
  }

  function commit(next: DateOnly | null) {
    onChange(next);
    setAnnouncement(
      next ? `Selected ${formatDateOnlyForA11y(next)}` : "Date cleared"
    );
    closePicker();
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openPicker();
    }
  }

  const displayText = value ? formatDateOnlyForDisplay(value) : placeholder;

  if (designSystem) return <div className="tt-field">
    <label htmlFor={triggerId}>{label}</label>
    <Button variant="secondary" id={triggerId} disabled={!isInteractive} aria-haspopup="dialog"
      aria-expanded={isOpen} aria-describedby={ariaDescribedBy} onClick={openPicker}>
      {displayText}
    </Button>
    <span aria-live="polite" className="sr-only">{announcement}</span>
    <DesignDateDialog open={isOpen} label={label.toLowerCase() === "date" ? "Choose date" : `Choose ${label.toLowerCase()} date`} value={value}
      onClose={closePicker} onChange={commit} minDate={minDate} maxDate={maxDate}
      clearable={clearable} todayLabel={todayLabel} clearLabel={clearLabel} />
  </div>;

  return (
    <div className="tt-field">
      <label htmlFor={triggerId}>{label}</label>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={!isInteractive}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-describedby={ariaDescribedBy}
        onClick={openPicker}
        onKeyDown={handleTriggerKeyDown}
        className="tt-focus tt-control"
        style={{ ...triggerStyle, color: value ? "var(--tt-ink)" : "var(--tt-text-3)" }}
      >
        <span style={triggerTextStyle}>
          {loading ? "Saving..." : displayText}
        </span>
        <CalendarGlyph />
      </button>

      <div aria-live="polite" style={visuallyHidden}>
        {announcement}
      </div>

      <DatePickerPopover
        open={isOpen}
        onRequestClose={closePicker}
        triggerRef={triggerRef}
        dialogHost={dialogHost}
        aria-label={label.toLowerCase() === "date" ? "Choose date" : `Choose ${label.toLowerCase()} date`}
      >
        <Calendar
          value={value}
          onSelect={commit}
          minDate={minDate}
          maxDate={maxDate}
        />

        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => commit(todayDateOnly())}
          >
            {todayLabel}
          </Button>

          {clearable ? (
            <Button
              type="button"
              variant="text"
              size="sm"
              onClick={() => commit(null)}
            >
              {clearLabel}
            </Button>
          ) : null}
        </div>
      </DatePickerPopover>
    </div>
  );
}

function CalendarGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
    </svg>
  );
}

const triggerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  minHeight: 44,
  textAlign: "left",
  appearance: "none",
};

const triggerTextStyle: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: "var(--font-body), system-ui, sans-serif",
};
