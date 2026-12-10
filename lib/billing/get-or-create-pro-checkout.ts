import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { createCreemCheckout } from "./create-creem-checkout";
import { deploymentCreemMode } from "./creem-api.server";
import { findOutstandingCheckouts, verifyOutstandingCheckout, type CheckoutIntent } from "./checkout-verification.server";
import { ensureUser } from "@/lib/supabase/ensureUser";
import { getBillingEntitlement } from "./entitlement.server";
import { PRO_PURCHASE_INTENT_MAX_AGE_SECONDS } from "./pro-purchase-intent";

type CheckoutResult =
  | { status: "checkout_ready"; checkoutUrl: string }
  | { status: "already_pro" | "payment_confirmed" | "creation_in_progress" | "checkout_unavailable" };

export async function getOrCreateProCheckout(input: { user: { id: string; email: string }; successUrl: string }) {
  const result = await getOrCreateBillingCheckout({ ...input, intent: "upgrade_pro" });
  return result.status === "payment_confirmed" ? { status: "already_pro" as const } : result;
}

export async function getOrCreateBillingCheckout({
  user, successUrl, intent,
}: {
  user: { id: string; email: string }; successUrl: string; intent: CheckoutIntent;
}): Promise<CheckoutResult> {
  let entitlement = await getBillingEntitlement(user.id);
  if (!entitlement) {
    await ensureUser(user);
    entitlement = await getBillingEntitlement(user.id);
  }
  if (!entitlement) return { status: "checkout_unavailable" };
  if (intent !== "upgrade_pro" && entitlement.source === "complimentary") return { status: "already_pro" };

  const outstanding = await findOutstandingCheckouts(user.id, [intent]);
  let openUrl: string | null = null;
  let uncertain = false;
  for (const attempt of outstanding) {
    const result = await verifyOutstandingCheckout(attempt);
    if (result.status === "confirmed") return { status: "payment_confirmed" };
    if (result.status === "open") openUrl ??= result.url;
    if (result.status === "pending" || result.status === "rejected") uncertain = true;
  }
  if (intent === "upgrade_pro" && entitlement.plan === "pro") return { status: "already_pro" };
  if (uncertain) return { status: "creation_in_progress" };
  if (openUrl) return { status: "checkout_ready", checkoutUrl: openUrl };

  const mode = deploymentCreemMode();
  const { data, error } = await supabaseAdmin.rpc("claim_billing_checkout_attempt", {
    p_user_id: user.id, p_intent: intent, p_ttl_seconds: PRO_PURCHASE_INTENT_MAX_AGE_SECONDS, p_lease_seconds: 120,
  });
  const claim = Array.isArray(data) ? data[0] : null;
  if (error || !claim) return { status: "checkout_unavailable" };
  if (claim.status === "already_pro") return { status: "already_pro" };
  if (!claim.should_create_checkout) return { status: "creation_in_progress" };

  const checkout = await createCreemCheckout({
    userId: user.id, email: user.email, requestId: claim.creem_request_id, successUrl,
    creditPack: intent === "upgrade_pro" ? undefined : intent,
  });
  if (!checkout.ok) {
    if (checkout.failureKind === "ambiguous") return { status: "creation_in_progress" };
    await supabaseAdmin.rpc("fail_billing_checkout_creation", {
      p_attempt_id: claim.attempt_id, p_lease_token: claim.lease_token, p_error_code: checkout.errorCode,
    });
    return { status: "checkout_unavailable" };
  }
  const recorded = await supabaseAdmin.rpc("record_creem_checkout", {
    p_attempt_id: claim.attempt_id, p_lease_token: claim.lease_token, p_checkout_id: checkout.checkoutId,
    p_checkout_url: checkout.checkoutUrl, p_mode: mode,
  });
  if (recorded.error || recorded.data !== true) return { status: "creation_in_progress" };
  return { status: "checkout_ready", checkoutUrl: checkout.checkoutUrl };
}
