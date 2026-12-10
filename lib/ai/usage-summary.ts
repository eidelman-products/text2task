import { z } from "zod";

export const aiUsageSummarySchema = z.object({
  plan: z.enum(["free", "pro"]),
  source: z.enum(["free", "paid", "complimentary", "legacy"]).optional(),
  renewsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  accessEndsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  billingMode: z.enum(["prod", "test"]).nullable().optional(),
  used: z.number().int().nonnegative(),
  allowance: z.number().int().positive(),
  resetAt: z.iso.datetime({ offset: true }).nullable(),
  creditBalance: z.number().int().nonnegative(),
  nearestExpiry: z.iso.datetime({ offset: true }).nullable(),
  actionsLeft: z.number().int().nonnegative(),
});

export type AiUsageSummary = z.infer<typeof aiUsageSummarySchema>;

export type AiQuotaNotice = {
  message: string;
  canUpgrade: boolean;
  canBuyCredits: boolean;
};

export function getAiQuotaNotice(payload: unknown): AiQuotaNotice | null {
  if (!payload || typeof payload !== "object"
      || !("message" in payload) || typeof payload.message !== "string") return null;

  const canUpgrade = "upgrade_required" in payload && payload.upgrade_required === true;
  const canBuyCredits = "credit_packs_available" in payload && payload.credit_packs_available === true;
  return canUpgrade || canBuyCredits ? { message: payload.message, canUpgrade, canBuyCredits } : null;
}
