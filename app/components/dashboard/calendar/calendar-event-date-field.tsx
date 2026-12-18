"use client";

import type { DateOnly } from "@/lib/tasks/date-only";
import { DateField } from "../ui/calendar/date-field";

export type CalendarEventDateFieldProps = {
  value: DateOnly | null;
  onChange: (next: DateOnly | null) => void;
  disabled?: boolean;
  invalid?: boolean;
  "aria-describedby"?: string;
};

export function CalendarEventDateField({
  value,
  onChange,
  disabled = false,
  invalid = false,
  "aria-describedby": ariaDescribedBy,
}: CalendarEventDateFieldProps) {
  return (
    <div data-invalid={invalid || undefined}>
      <DateField
        value={value}
        onChange={onChange}
        disabled={disabled}
        label="Date"
        placeholder="Set the event date"
        aria-describedby={ariaDescribedBy}
      />
    </div>
  );
}
