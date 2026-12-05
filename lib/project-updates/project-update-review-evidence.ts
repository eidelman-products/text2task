import { parseAmount } from "@/lib/tasks/parse-amount";
import type { ExistingProjectUpdateContext } from "./project-update-types";

export type BudgetOperation = {
  operation: "set" | "add" | "subtract";
  amount: number;
  currency: string | null;
  sourceQuote?: string;
};

const add = /\b(?:add|increase\s+by|increase\b[^.?!]{0,30}\bby|extra|on top of|more)\b|להוסיף|תוספת|נוסיף/u;
const subtract = /\b(?:subtract|reduce\s+by|reduce\b[^.?!]{0,30}\bby|decrease\s+by|cut\s+by|less|take off)\b|להפחית|תפחית|להוריד/u;
const absolute = /\b(?:(?:new|total|overall|project|revised|final)\s+(?:project\s+)?budget|budget\s+(?:is|of|to|at|should be)|set\s+(?:the\s+)?budget|budget:)\b|תקציב/u;
const budgetContext = /\b(?:budget|total|overall|price|cost)\b|תקציב/u;

function clauses(raw: string) {
  return raw.split(/(?:\r?\n|[!?;]|\.(?=\s|$))+/).map(part => part.trim()).filter(Boolean);
}

function moneyFromClause(clause: string) {
  return [...clause.matchAll(/(?:([$€₪£])\s*)?(\d[\d,]*(?:\.\d+)?)(?:\s*(USD|EUR|ILS|GBP|NIS|ש[״"׳']ח))?/giu)]
    .map(([, symbol, number, code]) => {
      const value = parseAmount((symbol ?? "") + number + (code ? " " + code.replace(/ש[״"׳']ח/u, "ILS") : ""));
      return { amount: value.amountValue, currency: value.currencyCode };
    })
    .filter(item => item.amount !== null);
}

export function groundBudgetOperation(raw: string, supplied?: BudgetOperation | null) {
  const options = clauses(raw).flatMap((quote) => {
    const text = quote.toLowerCase();
    if (/\b(?:don't|do not|no change to|unchanged|maybe|what if)\b|אולי/u.test(text)) return [];
    const addition = add.test(text);
    const subtraction = subtract.test(text);
    if (addition && subtraction) return [];
    const operation = addition ? "add" : subtraction ? "subtract" : absolute.test(text) ? "set" : null;
    const standaloneDelta = /^(?:(?:i|we) can )?(?:add|subtract|reduce by|cut by)\s*[$€₪£]\s*\d[\d,.]*\s*(?:more|extra)?$/iu.test(text);
    if (!operation || (!budgetContext.test(text) && (operation === "set" || (!supplied && !standaloneDelta)))) return [];
    const money = moneyFromClause(quote);
    if (money.length !== 1 || money[0].amount === null) return [];
    if (!budgetContext.test(text) && !money[0].currency) return [];
    if (supplied && (supplied.amount !== money[0].amount ||
        (supplied.currency && money[0].currency && supplied.currency !== money[0].currency))) return [];
    return [{ operation, amount: money[0].amount, currency: money[0].currency, sourceQuote: quote } satisfies BudgetOperation];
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

const wholeProject = /\b(?:(?:whole|entire|all of the)\s+(?:package|job|project|work)|(?:everything|all work)\s+(?:is due|by|ready by)|project[- ]wide|project\s+(?:deadline|due date|delivery|handoff)|(?:final|overall)\s+(?:project\s+)?(?:deadline|delivery|handoff|hand-off|date|files)|(?:project|package)\s+(?:is\s+)?due|completed project)\b|כל הפרויקט|(?:האתר|הפרויקט|החבילה)\s+כול[וה]|תאריך סופי|השלמת הפרויקט/iu;
const unchanged = /\b(?:keep|unchanged|stay(?:s)?|same|leave|still open|not decided|still undecided|no changes?)\b|להשאיר|תשאירו|ללא שינוי/iu;
const milestone = /\b(?:concepts?|mockups?|preview|milestone|draft|prototype|first pass)\b|סקיצות|טיוטה/iu;
const reschedule = /\b(?:move|reschedule|postpone|bring forward|push back)\b|תעבירו|לדחות|להקדים/iu;

export function deadlineEvidence(raw: string, projectDate: string | null | undefined, resolveDate: (text: string) => string | null) {
  // OCR line breaks can split a deadline-scope phrase within the same clause.
  const source = raw.replace(
    /\b(final|overall|whole|entire|project)[ \t]*\r?\n[ \t]*(?=(?:files|deadline|due date|delivery|handoff|hand-off|date|project|package|job|work)\b)/giu,
    "$1 ",
  );
  const candidates = clauses(source).map(quote => ({ quote, date: resolveDate(quote) }))
    .filter(item => item.date && !unchanged.test(item.quote));
  const project = candidates.find(item => wholeProject.test(item.quote) && (!projectDate || item.date === projectDate));
  return {
    project,
    milestone: candidates.filter(item => (milestone.test(item.quote) || reschedule.test(item.quote)) && !wholeProject.test(item.quote)),
    ambiguous: candidates.find(item => !wholeProject.test(item.quote) && !milestone.test(item.quote) && !reschedule.test(item.quote)),
  };
}
