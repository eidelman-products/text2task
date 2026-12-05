import { z } from "zod";
import type { JsonRecord } from "./project-update-types";
import { parseAmount } from "@/lib/tasks/parse-amount";

const BudgetOptionSchema = z.object({
  amount: z.string().min(1),
  amount_value: z.number().finite().nonnegative(),
  currency_code: z.string().regex(/^[A-Z]{3}$/).nullable(),
  budget_operation: z.enum(["add", "subtract", "set"]),
  budget_operand: z.number().finite().nonnegative(),
  budget_decrease: z.boolean(),
});

export function getBudgetReviewOptions(value?: JsonRecord | null) {
  if (value?.budget_options === undefined) return null;
  const parsed = z.tuple([BudgetOptionSchema, BudgetOptionSchema]).safeParse(value.budget_options);
  return parsed.success ? parsed.data : [];
}

export function getBudgetReviewTitle(previous: JsonRecord | null, proposed: JsonRecord | null) {
  const parsed = (value: JsonRecord | null) => {
    const fromText = parseAmount(typeof value?.amount === "string" ? value.amount : undefined);
    return { amount: fromText.amountValue ?? (typeof value?.amount_value === "number" ? value.amount_value : null),
      currency: fromText.currencyCode ?? (typeof value?.currency_code === "string" ? value.currency_code : null) };
  };
  const old = parsed(previous);
  const next = parsed(proposed);
  if (next.amount === null || !Number.isFinite(next.amount)) return "Budget change";
  const format = (amount: number, currency: string | null) => new Intl.NumberFormat("en-US",
    currency && /^[A-Z]{3}$/.test(currency) ? { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }
      : { maximumFractionDigits: 2 }).format(amount);
  const proposedTotal = format(next.amount, next.currency);
  if (old.amount === null || !Number.isFinite(old.amount)) return `Budget: ${proposedTotal}`;
  const before = format(old.amount, old.currency);
  const difference = next.amount - old.amount;
  const delta = old.currency === next.currency && Math.abs(difference) >= 0.005
    ? ` (${difference > 0 ? "+" : "−"}${format(Math.abs(difference), next.currency)})` : "";
  return `Budget: ${before} → ${proposedTotal}${delta}`;
}
