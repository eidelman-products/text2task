import { parseAmount } from "@/lib/tasks/parse-amount";
import { parseDeadline } from "@/lib/tasks/parse-deadline";

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const MONTHS = "january february march april may june july august september october november december".split(" ");
const NAMED_MONTH = MONTHS.map(month => month.length > 3 ? `${month.slice(0, 3)}(?:${month.slice(3)})?` : month).join("|");
const END_OF_MONTH = new RegExp(`\\bend of (${NAMED_MONTH})(?:[ ,]+(\\d{4}))?\\b`, "iu");
const MONTH_FIRST = new RegExp(`\\b(${NAMED_MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[ ,]+(\\d{4}))?\\b`, "iu");
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${NAMED_MONTH})(?:[ ,]+(\\d{4}))?\\b`, "iu");

const ISO_DAY = /\b\d{4}-\d{2}-\d{2}\b/u;

export function hasCalendarDay(text: string) {
  const translated = translateDeadline(text);
  return ISO_DAY.test(translated) || MONTH_FIRST.test(translated) || DAY_FIRST.test(translated);
}

export type NormalizedProjectUpdateBudget = {
  amount: string;
  amount_value: number;
  currency_code: string | null;
};

export type NormalizedProjectUpdateDeadline = {
  deadline_text: string;
  deadline_date: string | null;
};

function normalizeCurrencyCode(value: string | null | undefined) {
  const clean = String(value || "").trim().toUpperCase();

  return clean || null;
}

function formatAmountValue(value: number) {
  return Number.isInteger(value) ? String(value) : String(value);
}

function formatAmountDisplay(value: number, currencyCode: string | null) {
  const amount = formatAmountValue(value);

  return currencyCode ? `${amount} ${currencyCode}` : amount;
}

export function normalizeProjectUpdateBudget(input: {
  amountText: string;
  existingCurrencyCode?: string | null;
  existingAmountText?: string | null;
}): NormalizedProjectUpdateBudget | null {
  const amountText = input.amountText.trim();

  if (!amountText) {
    return null;
  }

  const parsed = parseAmount(amountText);

  if (!parsed.matched || parsed.amountValue === null) {
    return null;
  }

  const existingAmount = parseAmount(input.existingAmountText);
  const currencyCode = normalizeCurrencyCode(
    parsed.currencyCode ??
      input.existingCurrencyCode ??
      existingAmount.currencyCode
  );

  return {
    amount: formatAmountDisplay(parsed.amountValue, currencyCode),
    amount_value: parsed.amountValue,
    currency_code: currencyCode,
  };
}

function parseDateOnly(value: string | null | undefined): Date | null {
  const raw = String(value || "").trim();

  if (!raw) {
    return null;
  }

  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);

    if (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    ) {
      return date;
    }

    return null;
  }

  const parsed = new Date(raw);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
}

export function normalizeDateOnly(value: string | null | undefined) {
  const parsed = parseDateOnly(value);

  if (!parsed) {
    return null;
  }

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function formatDateOnly(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function resolveFollowingWeekday(input: {
  deadlineText: string;
  currentDeadlineDate?: string | null;
}) {
  const currentDate = parseDateOnly(input.currentDeadlineDate);

  if (!currentDate) {
    return null;
  }

  const match = input.deadlineText
    .toLowerCase()
    .match(/\b(?:the\s+)?following\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);

  if (!match) {
    return null;
  }

  const targetDay = WEEKDAYS[match[1]];
  const resolved = new Date(
    currentDate.getFullYear(),
    currentDate.getMonth(),
    currentDate.getDate(),
    12,
    0,
    0,
    0
  );
  let diff = targetDay - resolved.getDay();

  if (diff <= 0) {
    diff += 7;
  }

  resolved.setDate(resolved.getDate() + diff);

  return formatDateOnly(resolved);
}

export function resolveProjectUpdateDeadline(input: {
  deadlineText: string;
  currentDeadlineDate?: string | null;
  timeZone?: string;
}): NormalizedProjectUpdateDeadline {
  const deadlineText = input.deadlineText.trim();
  const translated = translateDeadline(deadlineText);
  const now = referenceDateInZone(input.timeZone);
  const statedDate = resolveStatedCalendarDate(translated, now);
  const deadlineDate = statedDate === undefined
    ? resolveFollowingWeekday(input) ?? parseDeadline(translated, now).deadlineDate
    : statedDate;

  return {
    deadline_text: deadlineText,
    deadline_date: normalizeDateOnly(deadlineDate),
  };
}

function resolveStatedCalendarDate(text: string, now: Date) {
  const iso = text.match(ISO_DAY);
  if (iso) return normalizeDateOnly(iso[0]);
  const monthFirst = text.match(MONTH_FIRST);
  const dayFirst = text.match(DAY_FIRST);
  const ending = monthFirst || dayFirst ? null : text.match(END_OF_MONTH);
  const namedMonth = ending?.[1] ?? monthFirst?.[1] ?? dayFirst?.[2];
  if (!namedMonth) return undefined;

  const monthIndex = MONTHS.findIndex(month => month.startsWith(namedMonth.toLowerCase()));
  const yearText = ending?.[2] ?? monthFirst?.[3] ?? dayFirst?.[3];
  const day = Number(monthFirst?.[2] ?? dayFirst?.[1]);
  const passed = monthIndex < now.getMonth() || (monthIndex === now.getMonth() && day < now.getDate());
  const year = yearText ? Number(yearText) : now.getFullYear() + Number(passed);
  if (ending) return formatDateOnly(new Date(year, monthIndex + 1, 0, 12));

  const date = new Date(year, monthIndex, day, 12);
  return date.getDate() === day && date.getMonth() === monthIndex ? formatDateOnly(date) : null;
}

function referenceDateInZone(timeZone?: string) {
  const now = new Date();
  if (!timeZone) return now;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "numeric", day: "numeric",
    }).formatToParts(now);
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(item => item.type === type)?.value);
    return new Date(part("year"), part("month") - 1, part("day"), 12);
  } catch {
    return now;
  }
}

function translateDeadline(text: string) {
  const weekdays: Record<string, string> = {
    ראשון: "Sunday", שני: "Monday", שלישי: "Tuesday", רביעי: "Wednesday",
    חמישי: "Thursday", שישי: "Friday", שבת: "Saturday",
  };
  const months: Record<string, string> = {
    ינואר: "January", פברואר: "February", מרץ: "March", אפריל: "April", מאי: "May", יוני: "June",
    יולי: "July", אוגוסט: "August", ספטמבר: "September", אוקטובר: "October", נובמבר: "November", דצמבר: "December",
  };
  return text
    .replace(/(\d{1,2})\s*(?:ב[־-]?)?(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)(?!\p{L})/gu,
      (_, day: string, month: string) => ` ${day} ${months[month]} `)
    .replace(/\b(?:the\s+)?last\s+(?:calendar\s+)?day\s+of\s+(?:(?:the|this)\s+)?month\b/giu, "end of month")
    .replace(/\b(?:the\s+)?last\s+(?:calendar\s+)?day\s+of\s+/giu, "end of ")
    .replace(/(?:ב|ל)?סוף החודש/g, " end of month ")
    .replace(/בעוד שבועיים/g, " in 2 weeks ")
    .replace(/בעוד\s+(\d+)\s+שבועות/g, " in $1 weeks ")
    .replace(/(?:ביום|ליום|יום)\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(\s+הבא)?/g,
      (_, day: string, next: string | undefined) => ` ${next ? "next " : ""}${weekdays[day]} `);
}
