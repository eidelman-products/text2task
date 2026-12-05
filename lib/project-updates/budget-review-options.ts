import { z } from "zod";
import type { JsonRecord } from "./project-update-types";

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
