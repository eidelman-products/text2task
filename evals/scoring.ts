import { parseAmount } from "@/lib/tasks/parse-amount";
import { parseDeadline } from "@/lib/tasks/parse-deadline";

export type Budget = { amount?: number; min?: number; max?: number; currency?: string; operation?: string; total?: number };
type ReviewChecks = {
  exactTitle?: string;
  displayClient?: string;
  reviewTitle?: string;
  reviewCount?: number;
  identityCount?: number;
};
export type Expected = ReviewChecks & {
  client?: string | null;
  primary?: string | null;
  budget?: Budget | null;
  projectDeadline?: string | null;
  taskDeadlines?: Record<string, string | undefined>;
  tasks?: string[];
  mismatch?: boolean;
  needsCheck?: boolean;
  senderWarningContains?: string[];
  noPreselection?: boolean;
  taskTitle?: string;
  budgetTitle?: string;
  bug?: string;
  suggestionTasks?: string[];
};
export type Observed = ReviewChecks & {
  client?: string | null;
  title?: string | null;
  budget?: Budget | null;
  unselectedBudgetOptions?: Budget[];
  projectDeadline?: string | null;
  tasks?: Array<{ title: string; due: string | null }>;
  mismatch?: boolean;
  needsCheck?: boolean;
  senderWarning?: string;
  noPreselection?: boolean;
  budgetTitle?: string;
  suggestionTasks?: string[];
};
export type Fields = Record<string, number>;

export function canonical(value: string | null | undefined) {
  return (value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

const equivalents: Record<string, string[]> = {
  website: ["web site", "5 page site", "5 page web"],
  instagram: ["ig templates", "ig stories", "social templates"],
  catalog: ["catalogue"],
  cards: ["loyalty card"],
  worksheets: ["worksheet"],
  "cup sleeves": ["cup sleeve", "sleeves"],
  "logo concepts": ["logo concept", "logo draft"],
  "first draft": ["initial draft"],
  "price card": ["pricing card"],
  "landing page": ["homepage", "landing"],
  "pdf": ["print ready", "print file"],
};
function matches(value: string | null | undefined, expected: string) {
  const phrase = canonical(expected);
  const haystack = " " + canonical(value) + " ";
  return [phrase, ...(equivalents[phrase] ?? [])].some(alias =>
    haystack.includes(" " + canonical(alias) + " ") || haystack.includes(" " + canonical(alias) + "s "));
}
export function dateFrom(value?: string | null) {
  if (!value) return null;
  return parseDeadline(value).deadlineDate ?? value.trim();
}

export function budgetFrom(value?: string | null, currency?: string | null): Budget | null {
  if (!value?.trim()) return null;
  const raw = value.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const parsed = parseAmount(value);
  const unit = currency ?? parsed.currencyCode ?? (
    /\$|\bUSD\b/i.test(value) ? "USD" : /€|\bEUR\b/i.test(value) ? "EUR" : /₪|\bILS\b|ש[״׳"']ח/i.test(value) ? "ILS" : undefined
  );
  const range = raw.match(/(\d+(?:\.\d+)?)\s*(?:[-–—]|to|ל[-־]?)\s*[$€₪]?\s*(\d+(?:\.\d+)?)/i);
  if (range) return { min: Number(range[1]), max: Number(range[2]), currency: unit };
  const number = raw.match(/\d+(?:\.\d+)?/);
  return number ? { amount: parsed.amountValue ?? Number(number[0]), currency: unit } : null;
}

export function score(expected: Expected, actual: Observed): Fields {
  const fields: Fields = {};
  if (expected.exactTitle !== undefined) fields.exactTitle = Number(actual.title === expected.exactTitle);
  if (expected.displayClient !== undefined) fields.displayClient = Number(actual.client === expected.displayClient);
  for (const key of ["reviewTitle", "reviewCount", "identityCount"] as const) {
    if (expected[key] !== undefined) fields[key] = Number(expected[key] === actual[key]);
  }
  if (expected.client !== undefined) fields.client = Number(canonical(expected.client) === canonical(actual.client));
  if (expected.primary !== undefined) fields.primary = Number(expected.primary ? matches(actual.title, expected.primary) : !actual.title);
  if (expected.primary && expected.client) fields.projectName = scoreProjectName(expected, actual);
  if (expected.budget !== undefined) {
    const want = expected.budget;
    const found = actual.budget;
    const valuesMatch = (have: Budget) => want && want.amount === have.amount && want.min === have.min &&
      want.max === have.max && want.currency === have.currency && (want.total === undefined || want.total === have.total);
    const options = actual.unselectedBudgetOptions;
    const validAlternative = !found && options?.length === 2 && options[0].operation !== options[1].operation &&
      options.some(have => have.operation === want?.operation && valuesMatch(have));
    fields.budget = Number(want ? Boolean((found && valuesMatch(found)) || validAlternative) : !found && !options?.length);
    if (want?.operation) fields.operation = Number(want.operation === found?.operation || Boolean(validAlternative));
  }
  if (expected.projectDeadline !== undefined) fields.projectDeadline = Number(expected.projectDeadline === (actual.projectDeadline ?? null));
  if (expected.mismatch !== undefined) fields.mismatch = Number(expected.mismatch === Boolean(actual.mismatch));
  if (expected.needsCheck !== undefined) fields.needsCheck = Number(expected.needsCheck === Boolean(actual.needsCheck));
  if (expected.senderWarningContains) fields.senderWarning = Number(expected.senderWarningContains.every(text => actual.senderWarning?.includes(text)));
  if (expected.noPreselection !== undefined) fields.noPreselection = Number(expected.noPreselection === actual.noPreselection);
  if (expected.taskTitle !== undefined) fields.taskTitle = Number(actual.tasks?.some(task => task.title === expected.taskTitle));
  if (expected.budgetTitle !== undefined) fields.budgetTitle = Number(actual.budgetTitle === expected.budgetTitle);
  if (expected.tasks !== undefined) {
    const found = actual.tasks ?? [];
    const remaining = [...found];
    let matched = 0;
    for (const task of expected.tasks) {
      const index = remaining.findIndex(item => matches(item.title, task));
      if (index >= 0) {
        matched++;
        remaining.splice(index, 1);
      }
    }
    fields.recall = expected.tasks.length ? matched / expected.tasks.length : Number(found.length === 0);
    fields.precision = found.length ? matched / found.length : Number(expected.tasks.length === 0);
  }
  if (expected.taskDeadlines !== undefined) {
    const examples = Object.entries(expected.taskDeadlines).filter(([, day]) => day !== undefined);
    fields.taskDeadline = examples.filter(([task, day]) =>
      actual.tasks?.some(item => matches(item.title, task) && dateFrom(item.due) === day)).length / Math.max(examples.length, 1);
  }
  if (expected.suggestionTasks !== undefined) {
    fields.suggestions = expected.suggestionTasks.filter(task => actual.suggestionTasks?.includes(task)).length / expected.suggestionTasks.length;
  }
  return fields;
}

export function scoreProjectName(expected: Expected, actual: Observed) {
  if (!expected.primary || !expected.client) return 0;
  return Number(matches(actual.title, expected.primary) && matches(actual.title, expected.client) &&
    !(expected.bug === "naming" && expected.tasks?.slice(1).some(task => matches(actual.title, task))));
}
