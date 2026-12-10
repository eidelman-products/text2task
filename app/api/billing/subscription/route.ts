import { NextResponse } from "next/server";
import { deploymentCreemMode } from "@/lib/billing/creem-api.server";
import { getBillingEntitlement } from "@/lib/billing/entitlement.server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    const entitlement = await getBillingEntitlement(user.id);
    const mode = deploymentCreemMode();
    const verified = entitlement?.source === "paid" && entitlement.mode === mode;
    return NextResponse.json({
      email: user.email,
      plan: entitlement?.plan ?? "free",
      source: entitlement?.source ?? "free",
      subscription_status: verified ? entitlement.status : null,
      renews_at: verified ? entitlement.renewsAt : null,
      access_ends_at: verified || entitlement?.source === "complimentary" ? entitlement.accessEndsAt : null,
      started_at: verified ? entitlement.startedAt : null,
      last_payment_amount: verified ? entitlement.lastPaymentAmount : null,
      last_payment_currency: verified ? entitlement.lastPaymentCurrency : null,
      will_end: verified && entitlement.willEnd,
      has_billing_portal: Boolean(entitlement?.customerId && entitlement.subscriptionId &&
        (entitlement.mode === null || verified)),
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Failed to load subscription" }, { status: 503, headers });
  }
}
