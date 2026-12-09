import type { TextExtractedProjectMetadata } from "@/lib/extraction/schemas";
import { dateOnlyToLocalDate, localDateToDateOnly, parseDateOnly } from "@/lib/tasks/date-only";
import { parseAmount } from "@/lib/tasks/parse-amount";
import type { PreviewProjectGroup } from "../editable-preview-list";
import type { TaskRow } from "../tasks/task-types";

export type ReviewFieldKind = "task" | "date" | "budget" | "client";
export type SourceMark = { start: number; end: number; kind: ReviewFieldKind; fields: string[] };
type DeadlineEvidence = NonNullable<TextExtractedProjectMetadata["deadline_sources"]>[number];
type BudgetDecision = { question: string; quote: string; options: string[] };

export type ReviewEvidence = {
  projectDeadline?: DeadlineEvidence;
  taskDeadlines: Record<string, DeadlineEvidence>;
  budget?: BudgetDecision;
};

const dayNames = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun";
const monthNames = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const datePattern = new RegExp(
  String.raw`\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|(?:` + monthNames +
  String.raw`)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:` + monthNames +
  String.raw`)(?:,?\s+\d{4})?|(?:(?:next|this)\s+)?(?:` + dayNames +
  String.raw`)|today|tomorrow|(?:end of|next|this)\s+(?:the\s+)?(?:week|month|year)|(?:in|within)\s+\d+\s+(?:days?|weeks?|months?))\b` +
  String.raw`|(?<!\p{L})(?:מחרתיים|מחר|היום|(?:יום\s+)?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)(?:\s+הבא)?|סוף\s+(?:השבוע|החודש)|\d{1,2}\s+ב(?:ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר))(?!\p{L})`,
  "giu",
);
const currency = String.raw`(?:USD|EUR|GBP|ILS|NIS|dollars?|euros?|pounds?|shekels?|שקלים?|ש[״"׳']ח)(?!\p{L})`;
const number = String.raw`\d[\d,]*(?:\.\d+)?`;
const moneyPattern = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:[$€£₪]\s*|` + currency + String.raw`\s+)?` +
  number + String.raw`(?:\s*(?:[$€£₪]|` + currency + String.raw`))?(?![\p{L}\p{N}])`, "giu");
const budgetCue = /\b(?:budget|price|cost|fee)\b|תקציב|מחיר/iu;
const unsureBudget = /\b(?:or|between|maybe|up to|at most|around|approximately|tbd|undecided)\b|\d\s*[-–—]\s*[$€£₪]?\s*\d|(?:^|\s)(?:או|אולי|בערך|עד)(?:\s|$)/iu;
const noiseWords = new Set(["the", "a", "of", "to", "and", "for", "please", "make", "add", "send", "update", "design",
  "edit", "create", "build", "new", "refresh", "write", "replace", "change", "prepare", "client",
  "את", "של", "או", "וגם", "על", "עם", "חדש", "להוסיף", "לעדכן", "לשלוח", "להכין"]);

export function fieldKey(groupId: string, field: "client" | "contact" | "email" | "phone" | "budget" | "deadline") {
  return groupId + "-" + field;
}

export function taskFieldKey(taskId: string, field: "title" | "date") {
  return taskId + "-" + field;
}

function normalizeClientName(value: string) {
  return value.trim().toLowerCase();
}

export function getReviewClients(tasks: TaskRow[]) {
  const names = new Map<string, { name: string; id?: string; contactName?: string }>();
  for (const task of tasks) {
    const name = (task.client?.name || task.project?.client_name || "").trim();
    const key = normalizeClientName(name);
    if (key && !names.has(key)) names.set(key, {
      name, id: task.client?.id || task.project?.client_id || undefined,
      contactName: task.client?.contact_name || undefined,
    });
  }
  return names;
}

export function findReviewClient(clients: ReturnType<typeof getReviewClients>, name: string) {
  return clients.get(normalizeClientName(name));
}

function budgetDecision(text: string, extracted: string): BudgetDecision | undefined {
  const parts = text.split(/\r?\n|[!?;]|\.(?=\s|$)/u);
  const cues = parts.flatMap((part) => {
    const index = part.search(budgetCue);
    if (index < 0) return [];
    return [part.slice(index).split(/,\s+(?=\p{L})|\s+(?:and|but|with)\s+(?=\p{L})/iu)[0].trim()];
  });
  const parsed = parseAmount(extracted);
  const quote = cues.find((part) => unsureBudget.test(part)) || cues.find((part) => /\d/u.test(part));
  const budgetText = quote ?? extracted;
  const dated = [...budgetText.matchAll(datePattern)];
  const money = [...budgetText.matchAll(moneyPattern)].flatMap((match) => {
    const amount = parseAmount(match[0]);
    const insideDate = dated.some((date) => match.index >= date.index && match.index < date.index + date[0].length);
    return amount.amountValue !== null && (amount.currencyCode || !insideDate) ? [amount] : [];
  });
  const rawCurrency = [...budgetText.matchAll(new RegExp(currency, "giu"))]
    .map(([token]) => parseAmount("1 " + token).currencyCode);
  const codes = [...new Set([...money.map((part) => part.currencyCode), ...rawCurrency].flatMap((code) => code ? [code] : []))];
  const amounts = [...new Set(money.flatMap(({ amountValue }) => amountValue === null ? [] : [amountValue]))];
  const uncertain = Boolean(quote && unsureBudget.test(quote));
  if (amounts.length > 1 || uncertain && amounts.length !== 1 || extracted && parsed.amountValue === null) {
    const options = money.flatMap(({ amountValue, currencyCode }) => {
      const code = currencyCode ?? (codes.length === 1 ? codes[0] : null);
      return code && amountValue !== null ? [amountValue + " " + code] : [];
    });
    return { question: "What budget should we use?", quote: quote || extracted, options: [...new Set(options)].slice(0, 4) };
  }
  const amount = amounts[0] ?? parsed.amountValue;
  if (amount !== null && (codes.length > 1 || (codes.length === 0 && (quote || !parsed.currencyCode)))) {
    return { question: "Which currency did the client mean?", quote: quote || extracted,
      options: (codes.length ? codes : ["USD", "ILS", "EUR", "GBP"]).map((code) => amount + " " + code) };
  }
  if (uncertain && amount !== null) {
    const code = codes[0] ?? parsed.currencyCode;
    return { question: "What budget should we use?", quote: quote || extracted, options: code ? [amount + " " + code] : [] };
  }
  return undefined;
}

function legacyDeadline(metadata: TextExtractedProjectMetadata | null): DeadlineEvidence | undefined {
  const quote = metadata?.deadline_review_quote;
  if (!quote) return;
  const date = parseDateOnly(metadata.deadline_review_date);
  const choices = date ? [date] : [];
  // Older results carry one suggested "next weekday" date rather than both readings.
  if (date && new RegExp("\\bnext\\s+(?:" + dayNames + ")\\b", "iu").test(quote)) {
    const following = dateOnlyToLocalDate(date);
    following.setDate(following.getDate() + 7);
    choices.push(localDateToDateOnly(following));
  }
  return { quotes: [quote], choices };
}

export function getReviewEvidence(group: PreviewProjectGroup, text: string, metadata: TextExtractedProjectMetadata | null): ReviewEvidence {
  const sources = metadata?.deadline_sources;
  return {
    projectDeadline: sources ? sources.find(({ task_index }) => task_index === undefined) : legacyDeadline(metadata),
    taskDeadlines: Object.fromEntries(group.items.flatMap(({ preview, originalIndex }) => {
      const evidence = sources?.find(({ task_index }) => task_index === originalIndex);
      return evidence ? [[preview.previewId, evidence]] : [];
    })),
    budget: budgetDecision(text, group.amount),
  };
}

const wordPattern = /[\p{L}\p{M}\p{N}]+/gu;
const words = (text: string) => [...text.matchAll(wordPattern)].map((match) => ({
  value: match[0].normalize("NFKC").toLowerCase(), start: match.index, end: match.index + match[0].length,
}));

function sameWords(source: ReturnType<typeof words>, phrase: ReturnType<typeof words>) {
  return source.flatMap((word, i) => phrase.length && phrase.every((part, j) => source[i + j]?.value === part.value)
    ? [{ start: word.start, end: source[i + phrase.length - 1].end }] : []);
}

function taskMatches(source: ReturnType<typeof words>, title: string) {
  const titleWords = words(title);
  const exact = sameWords(source, titleWords);
  if (exact.length) return exact;
  let best: { start: number; end: number }[] = [];
  for (let size = Math.min(titleWords.length, 6); size > 0; size -= 1) {
    for (let i = 0; i <= titleWords.length - size; i += 1) {
      const part = titleWords.slice(i, i + size);
      if (!part.some(({ value }) => value.length >= 3 && !noiseWords.has(value))) continue;
      const matches = sameWords(source, part);
      if (matches.length === 1) best = [...best, ...matches];
    }
    if (best.length) return best;
  }
  return best;
}

function sourceDateRanges(text: string, source: ReturnType<typeof words>, quotes: string[]) {
  return quotes.flatMap((quote) => sameWords(source, words(quote)).flatMap(({ start, end }) =>
    [...text.slice(start, end).matchAll(datePattern)].map((match) => ({
      start: start + match.index, end: start + match.index + match[0].length,
    })),
  ));
}

export function getSourceMarks(text: string, groups: { group: PreviewProjectGroup; evidence: ReviewEvidence }[]) {
  const source = words(text);
  const proposals: SourceMark[] = [];
  function mark(ranges: { start: number; end: number }[], kind: ReviewFieldKind, field: string) {
    ranges.forEach((range) => proposals.push({ ...range, kind, fields: [field] }));
  }
  const money = [...text.matchAll(moneyPattern)];
  for (const { group, evidence } of groups) {
    const id = group.items[0].preview.previewId;
    const people = {
      client: group.clientName === "Unassigned" ? "" : group.clientName,
      contact: group.contactName === group.clientName ? "" : group.contactName,
      email: group.client_email,
      phone: group.client_phone,
    };
    for (const field of ["client", "contact", "email", "phone"] as const) {
      if (people[field]) mark(sameWords(source, words(people[field])), "client", fieldKey(id, field));
    }
    const budgetRanges = evidence.budget
      ? sameWords(source, words(evidence.budget.quote))
      : [];
    const projectAmount = parseAmount(group.amount);
    const withinBudgetQuote = (start: number, end: number) =>
      budgetRanges.some((range) => start >= range.start && end <= range.end + 1);
    mark(money.flatMap((match) => {
      const amount = parseAmount(match[0]);
      const equivalent = projectAmount.amountValue !== null && projectAmount.amountValue === amount.amountValue &&
        projectAmount.currencyCode === amount.currencyCode;
      const end = match.index + match[0].length;
      return equivalent || withinBudgetQuote(match.index, end) ? [{ start: match.index, end }] : [];
    }), "budget", fieldKey(id, "budget"));
    mark([...text.matchAll(new RegExp(currency, "giu"))].flatMap((match) => {
      const end = match.index + match[0].length;
      return withinBudgetQuote(match.index, end) ? [{ start: match.index, end }] : [];
    }), "budget", fieldKey(id, "budget"));
    mark(sourceDateRanges(text, source, evidence.projectDeadline?.quotes ?? []), "date", fieldKey(id, "deadline"));
    for (const { preview } of group.items) {
      mark(taskMatches(source, preview.task), "task", taskFieldKey(preview.previewId, "title"));
      const quotes = evidence.taskDeadlines[preview.previewId]?.quotes ?? [preview.deadline_original_text ?? ""];
      mark(sourceDateRanges(text, source, quotes), "date", taskFieldKey(preview.previewId, "date"));
    }
  }
  // Prefer literal dates, money and client details when a paraphrased task overlaps them.
  proposals.sort((a, b) => Number(a.kind === "task") - Number(b.kind === "task") ||
    (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const marks: SourceMark[] = [];
  for (const proposal of proposals) {
    const overlap = marks.find(({ start, end }) => start < proposal.end && proposal.start < end);
    if (!overlap) marks.push(proposal);
    else if (overlap.start === proposal.start && overlap.end === proposal.end && overlap.kind === proposal.kind) {
      overlap.fields = [...new Set([...overlap.fields, ...proposal.fields])];
    }
  }
  return marks.sort((a, b) => a.start - b.start);
}
