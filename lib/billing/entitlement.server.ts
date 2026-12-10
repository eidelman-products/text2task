import "server-only";

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";

const date = z.iso.datetime({ offset: true }).nullable();
const entitlementSchema = z.object({
  plan: z.enum(["free", "pro"]),
  source: z.enum(["free", "paid", "complimentary", "legacy"]),
  renewsAt: date,
  accessEndsAt: date,
  startedAt: date,
  lastPaymentAmount: z.number().int().nonnegative().nullable(),
  lastPaymentCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  status: z.string().nullable(),
  willEnd: z.boolean(),
  customerId: z.string().nullable(),
  subscriptionId: z.string().nullable(),
  mode: z.enum(["prod", "test"]).nullable(),
});

export async function getBillingEntitlement(userId: string) {
  const { data, error } = await supabaseAdmin.rpc("resolve_billing_entitlement", {
    p_user_id: userId,
    p_now: new Date().toISOString(),
  });
  if (error) throw new Error("Could not resolve billing entitlement");
  return data === null ? null : entitlementSchema.parse(data);
}
