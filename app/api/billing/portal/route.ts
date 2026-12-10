import { NextResponse } from "next/server";
import { deploymentCreemMode, isCreemUrl, requestCreem } from "@/lib/billing/creem-api.server";
import { readSubscriptionEvidence } from "@/lib/billing/creem-evidence.server";
import { getBillingEntitlement } from "@/lib/billing/entitlement.server";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";
import { getPortalUrl } from "./creem-response";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });

    const entitlement = await getBillingEntitlement(user.id);
    const product = process.env.CREEM_PRODUCT_ID?.trim();
    if (!entitlement?.customerId || !entitlement.subscriptionId || !product ||
        (entitlement.mode !== null && entitlement.mode !== deploymentCreemMode())) {
      return NextResponse.json({ error: "Billing portal unavailable" }, { status: 403, headers });
    }
    if (entitlement.mode === null && !await readSubscriptionEvidence(entitlement.subscriptionId, entitlement.customerId, product)) {
      return NextResponse.json({ error: "Billing portal unavailable" }, { status: 403, headers });
    }
    const url = getPortalUrl(await requestCreem("customers/billing", { customer_id: entitlement.customerId }));
    if (!isCreemUrl(url)) throw new Error("Invalid billing portal response");
    return NextResponse.json({ url }, { headers });
  } catch {
    return NextResponse.json({
      code: "BILLING_PORTAL_UNAVAILABLE",
      error: "Could not open the billing portal. Please try again.",
    }, { status: 502, headers });
  }
}
