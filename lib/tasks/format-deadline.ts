import { parseDeadline } from "./parse-deadline";
import { dateOnlyToLocalDate, parseDateOnly, parseStoredDeadline } from "./date-only";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function formatDateToMMDDYY(date: Date) {
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const year = String(date.getFullYear()).slice(-2);

  return `${month}/${day}/${year}`;
}

function tryParseIsoLike(value: string) {
  const dateOnly = parseStoredDeadline(value);
  return dateOnly ? dateOnlyToLocalDate(dateOnly) : null;
}

function tryParseSlashDate(value: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
  if (!match) return null;
  const [, first, second, rawYear] = match;
  const year = rawYear.length === 2 ? "20" + rawYear : rawYear;
  const a = first.padStart(2, "0");
  const b = second.padStart(2, "0");
  const day = parseDateOnly([year, a, b].join("-")) ?? parseDateOnly([year, b, a].join("-"));
  return day ? dateOnlyToLocalDate(day) : null;
}

export function formatDeadline(
  deadlineText?: string | null,
  deadlineDate?: string | null
) {
  // 1) אם יש ISO / deadline_date תקין - תמיד נציג MM/DD/YY
  if (deadlineDate?.trim()) {
    const isoDate = tryParseIsoLike(deadlineDate.trim());
    if (isoDate) {
      return formatDateToMMDDYY(isoDate);
    }
  }

  const rawText = (deadlineText || "").trim();
  if (!rawText) return "";

  // 2) אם הטקסט עצמו כבר ISO / datetime
  const isoFromText = tryParseIsoLike(rawText);
  if (isoFromText) {
    return formatDateToMMDDYY(isoFromText);
  }

  // 3) אם הטקסט הוא תאריך עם /
  const slashDate = tryParseSlashDate(rawText);
  if (slashDate) {
    return formatDateToMMDDYY(slashDate);
  }

  // 4) אם זה טקסט טבעי כמו tomorrow / end of month / next week
  const parsed = parseDeadline(rawText);
  if (parsed.deadlineDate) {
    const parsedDate = tryParseIsoLike(parsed.deadlineDate);
    if (parsedDate) {
      return formatDateToMMDDYY(parsedDate);
    }
  }

  // 5) fallback - לא הצלחנו להבין, מחזירים את הטקסט המקורי
  return rawText;
}
