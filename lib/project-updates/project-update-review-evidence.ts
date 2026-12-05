import { parseAmount } from "@/lib/tasks/parse-amount";
import type { ExistingProjectUpdateContext } from "./project-update-types";

export type BudgetOperation = {
  operation: "set" | "add" | "subtract";
  amount: number;
  currency: string | null;
  sourceQuote?: string;
};

const addition = /\b(?:add|extra|more|another|increase\s+(?:(?:the\s+)?(?:project\s+)?budget\s+)?by|on\s+top(?:\s+of)?|plus)\b|(?<!\p{L})(?:ו?להוסיף|ו?תוסיפו|ו?תוסיף|ו?עוד|ו?תוספת|ו?נוסף|ו?נוסיף)(?!\p{L})/giu;
const reduction = /\b(?:subtract|reduce(?:\s+by)?|decrease\s+by|cut\s+by|less|take\s+off)\b|(?<!\p{L})(?:ו?להפחית|ו?תפחיתו?|ו?להוריד|ו?תורידו?|ו?פחות)(?!\p{L})/giu;
const absolute = /\b(?:budget\s*(?:is\b|of\b|to\b|at\b|should be\b|:)|(?:set|change|replace|update)\b[^.!?]{0,30}\bbudget\b|use\b[^.!?]{0,45}\bas\s+(?:the\s+)?(?:project\s+)?budget\b|(?:new|approved|revised|final|overall|total)\s+(?:project\s+)?budget\b)|(?:תקציב(?:\s+הפרויקט)?\s*(?:הוא|יהיה|נקבע|:)|(?:תקציב חדש|סכום סופי|סך התקציב))/iu;
const budgetContext = /\b(?:budget|total|overall|price|cost)\b|תקציב|סכום/u;
const budgetUncertainty = /\b(?:don['’]t|do not|no changes? to|unchanged|maybe|what if|or|at (?:most|least)|up to|less than|more than)\b|אולי|אל ת|ללא שינוי|(?:עד|או)\s*[₪$€£]?\s*\d/iu;

function clauses(raw: string) {
  return raw.split(/(?:\r?\n|[!?;]|\.(?=\s|$))+/).map(part => part.trim()).filter(Boolean);
}

function moneyFromClause(clause: string) {
  return [...clause.matchAll(/(?:([$€₪£])\s*)?(\d[\d,]*(?:\.\d+)?)(?:\s*(USD\b|EUR\b|ILS\b|GBP\b|NIS\b|ש[״"׳']ח|שקלים))?/giu)]
    .map(match => {
      const [mention, symbol, number, code] = match;
      const currency = code?.replace(/ש[״"׳']ח|שקלים/u, "ILS");
      const value = parseAmount((symbol ?? "") + number + (currency ? " " + currency : ""));
      return { amount: value.amountValue, currency: value.currencyCode, start: match.index, end: match.index + mention.length };
    })
    .filter(item => item.amount !== null);
}

function cueNearAmount(text: string, cue: RegExp, start: number, end: number) {
  return Array.from(text.matchAll(cue)).some(match => {
    const between = match.index < start ? text.slice(match.index + match[0].length, start) : text.slice(end, match.index);
    return between.length <= 28 && /^[^\d,.:;!?]*$/u.test(between) && between.trim().split(/\s+/u).length <= 4;
  });
}

export function groundBudgetOperation(raw: string): BudgetOperation | null {
  const options = clauses(raw).flatMap((quote) => {
    const text = quote.toLowerCase();
    if (budgetUncertainty.test(text) || /\d\s*(?:%|percent\b|אחוז)/iu.test(text)) return [];
    const money = moneyFromClause(quote);
    if (money.length !== 1 || money[0].amount === null) return [];
    const { amount, currency, start, end } = money[0];
    const add = cueNearAmount(text, addition, start, end);
    const subtract = cueNearAmount(text, reduction, start, end);
    if (add && subtract) return [];
    const before = text.slice(0, start).trim();
    const after = text.slice(end).trim();
    const standaloneDelta = (/^(?:(?:i|we)\s+(?:can|could|will)\s+|please\s+)?(?:add|put\s+in\s+another|subtract|reduce\s+by|decrease\s+by|cut\s+by|increase\s+by|another|extra|plus)$/iu.test(before) &&
      /^(?:more|extra|on top)?$/iu.test(after)) || (!before && /^(?:more|extra|less|on top)$/iu.test(after));
    if (!budgetContext.test(text) && !standaloneDelta && !(absolute.test(text) && currency)) return [];
    const operation = add ? "add" : subtract ? "subtract" : absolute.test(text) ? "set" : null;
    return operation ? [{ operation, amount, currency, sourceQuote: quote } satisfies BudgetOperation] : [];
  });
  const unique = new Map(options.map(item => [JSON.stringify([item.operation, item.amount, item.currency]), item]));
  return unique.size === 1 ? Array.from(unique.values())[0] : null;
}

type ExistingBudget = Pick<ExistingProjectUpdateContext["project"], "amount" | "amount_value" | "currency_code">;

export function calculateBudgetChange(project: ExistingBudget, operation: BudgetOperation) {
  const legacy = parseAmount(project.amount);
  const current = project.amount_value ?? legacy.amountValue;
  const currentCurrency = project.currency_code ?? legacy.currencyCode;
  const currency = operation.currency ?? currentCurrency;
  if (operation.operation !== "set" && (current === null || (operation.currency && operation.currency !== currentCurrency))) return null;
  const places = currency === "JPY" ? 0 : 2;
  const scale = 10 ** places;
  const operand = Math.round(operation.amount * scale);
  const base = Math.round((current ?? 0) * scale);
  if (!Number.isSafeInteger(operand) || !Number.isSafeInteger(base) || operand < 0 ||
      Math.abs(operation.amount * scale - operand) > 1e-6) return null;
  const total = operation.operation === "add" ? base + operand : operation.operation === "subtract" ? base - operand : operand;
  if (!Number.isSafeInteger(total) || total < 0) return null;
  return {
    amount: currency ? `${total / scale} ${currency}` : String(total / scale),
    amount_value: total / scale,
    currency_code: currency,
    budget_operation: operation.operation,
    budget_operand: operation.amount,
    budget_decrease: current !== null && (currentCurrency === currency || !currentCurrency) && total < base,
  };
}

function normalizeIdentity(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export function groundedSenderMismatch(
  sender: { name: string | null; organization: string | null } | null | undefined,
  source: string,
  context: ExistingProjectUpdateContext,
) {
  const text = " " + normalizeIdentity(source) + " ";
  const expectedOrg = context.client?.name ?? context.project.client_name;
  const expectedContact = context.project.contact_name;
  const declaration = source.match(/(?:^|[\n.!?])\s*(?:hi[!,]?\s*)?(?:it['’]s\s+|this is\s+|i['’]m\s+)?([\p{L}][\p{L}\p{M}'’-]{1,29})\s+(?:here\s+)?(?:from|at)\s+([^\n.!?,]{2,65})/iu)
      ?? source.match(/^\s*(?:hi[,!]\s*)?([\p{L}][\p{L}\p{M}'’-]{1,29})\s*[|/]\s*([^\n.!?,]{2,65})/iu);
  const signature = source.match(/(?:[—–]\s*|(?:thanks|regards|cheers),\s*)([\p{L}][\p{L}\p{M}'’-]{1,29})\s*[.!]?\s*$/iu);
  const grounded = (value: string | null | undefined) => {
    const normalized = normalizeIdentity(value ?? "");
    return normalized.length > 1 && text.includes(" " + normalized + " ") ? value?.trim() ?? null : null;
  };
  const organization = grounded(sender?.organization) ?? grounded(declaration?.[2]);
  const name = grounded(sender?.name) ?? grounded(declaration?.[1] ?? signature?.[1]);
  const same = (a: string, b: string) => {
    const left = normalizeIdentity(a);
    const right = normalizeIdentity(b);
    return left === right || (" " + left + " ").includes(" " + right + " ") || (" " + right + " ").includes(" " + left + " ");
  };
  if (organization && expectedOrg && !same(organization, expectedOrg)) return { name, organization, expectedOrg };
  if (!organization && name && expectedContact && expectedOrg && !same(name, expectedContact)) return { name, organization, expectedOrg };
  return null;
}

const wholeProject = /\b(?:(?:whole|entire|all(?: of the)?)\s+(?:package|job|project|work|deliverables|files|outputs)|everything|project[- ]wide|project\s+(?:deadline|due date|delivery|handoff)|(?:final|overall)\s+(?:project\s+)?(?:deadline|delivery|handoff|hand-off|date|files|submission)|(?:project|package)\s+(?:is\s+)?due|(?:complete|completed|full)\s+(?:project|commission|package|delivery))\b|כל\s+(?:הפרויקט|העבודה|התוצרים|הקבצים|החבילה)|(?:האתר|הפרויקט|החבילה|העבודה)\s+כול[וה]|תאריך סופי|מועד סופי|השלמת הפרויקט/iu;
const unchanged = /\b(?:keep|unchanged|stay(?:s)?|same|leave|still open|not decided|still undecided|no changes?)\b|להשאיר|תשאירו|ללא שינוי/iu;
const milestone = /\b(?:concepts?|mockups?|preview|milestone|draft|prototype|first pass)\b|סקיצות|טיוטה|אבני דרך/iu;
export const deadlineReschedule = /\b(?:move|reschedule|postpone|bring forward|push back|delay)\b|תעבירו|תדחו|לדחות|להקדים|להזיז/iu;
const alternativeDate = /\b(?:or|either|tentative|possibly|maybe)\b|(?:^|\s)(?:או|אולי)(?:\s|$)/iu;

type DatedQuote = { quote: string; date: string };

export function deadlineEvidence(raw: string, resolveDate: (text: string) => string | null, singleDeliverable = false) {
  // Rejoin physical line wraps inside paragraphs before testing deadline scope.
  const source = raw.replace(/(?<![.!?;\r\n])\r?\n(?!\s*[\r\n])/g, " ");
  const datedClauses = (quote: string): DatedQuote[] => {
    const date = resolveDate(quote);
    if (!date) return [];
    for (const boundary of quote.matchAll(/,(?!\s*\d{4}\b)|\s+(?:and|but|then|וגם|אבל)\s+/giu)) {
      const left = quote.slice(0, boundary.index).trim();
      const right = quote.slice(boundary.index + boundary[0].length).trim();
      if (resolveDate(left) && resolveDate(right)) return [...datedClauses(left), ...datedClauses(right)];
    }
    return [{ quote, date }];
  };
  const candidates = clauses(source).flatMap(datedClauses).filter(item => !unchanged.test(item.quote));
  const certain = candidates.filter(item => !alternativeDate.test(item.quote));
  const whole = certain.filter(item => wholeProject.test(item.quote) && !milestone.test(item.quote));
  const single = candidates.length === 1 && certain[0] && singleDeliverable &&
    !milestone.test(certain[0].quote) && !deadlineReschedule.test(certain[0].quote) ? certain[0] : null;
  const project = whole.length === 1 ? whole[0] : whole.length === 0 ? single : null;
  return {
    project,
    taskCandidates: certain.filter(item => item !== project && !whole.includes(item)),
    ambiguous: candidates.filter(item => !certain.includes(item) || (item !== project && whole.includes(item))),
  };
}

function deadlineTitleTokens(value: string) {
  return normalizeIdentity(value).split(" ").filter(word => word.length > 1 &&
    !/^(?:the|of|and|for|to|please|create|design|prepare|make|build|supply|deliver|update|draft|first|one|להכין|לעצב|ליצור|את|של|עבור)$/u.test(word));
}

export function matchDatedTask<T>(tasks: readonly T[], title: (task: T) => string, quote: string, allowPartial = false): T | undefined {
  const words = new Set(deadlineTitleTokens(quote));
  const hasWord = (word: string) => words.has(word) || (/^[a-z]{4,}$/u.test(word) &&
    (words.has(`${word}s`) || (word.endsWith("s") && words.has(word.slice(0, -1))))) ||
    (/^\p{Script=Hebrew}{3,}$/u.test(word) && ["ה", "ל", "ב", "ו", "לכ"].some(prefix => words.has(prefix + word)));
  const matches = tasks.map(task => {
    const tokens = deadlineTitleTokens(title(task));
    const matched = tokens.filter(hasWord).length;
    return { task, matched, exact: matched > 0 && matched === tokens.length };
  });
  const exact = matches.filter(item => item.exact);
  if (exact.length) return exact.length === 1 ? exact[0].task : undefined;
  const partial = matches.filter(item => item.matched > 0);
  return allowPartial && partial.length === 1 ? partial[0].task : undefined;
}
