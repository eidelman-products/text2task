import "server-only";

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { CREDIT_PACKS, isCreditPack, type CreditPack } from "./credit-packs";
import { getCreditPackProductId, matchesCreditCheckout } from "./credit-packs.server";
import { deploymentCreemMode, isCreemUrl } from "./creem-api.server";
import {
  checkoutId, metadataMatchesUser, providerId, readCheckoutEvidence, readPaidCheckoutTransaction,
  readSnapshotDetails, readSubscriptionEvidence,
} from "./creem-evidence.server";

export type CheckoutIntent = "upgrade_pro" | CreditPack;
export type Verification =
  | { status: "open"; url: string }
  | { status: "pending" | "confirmed" | "closed" | "rejected" };

const attemptFields = "user_id,intent,status,creem_request_id,provider_checkout_id,provider_mode,checkout_url,expires_at";
const attemptSchema = z.object({
  user_id: z.uuid(),
  intent: z.enum(["upgrade_pro", "credits_100", "credits_300"]),
  status: z.string(),
  creem_request_id: z.string(),
  provider_checkout_id: checkoutId.nullable(),
  provider_mode: z.enum(["prod", "test"]).nullable(),
  checkout_url: z.string().nullable(),
  expires_at: z.string(),
});
type Attempt = z.infer<typeof attemptSchema>;

function legacyCheckoutId(url: string | null) {
  if (!isCreemUrl(url)) return null;
  const parsed = new URL(url);
  const candidate = parsed.searchParams.get("checkout_id") ??
    parsed.pathname.split("/").find(part => checkoutId.safeParse(part).success);
  return checkoutId.safeParse(candidate).data ?? null;
}

async function findAttempt(requestId: string) {
  const { data, error } = await supabaseAdmin.from("billing_checkout_attempts")
    .select(attemptFields).eq("creem_request_id", requestId).maybeSingle();
  if (error) throw new Error("Could not load checkout attempt");
  return data ? attemptSchema.parse(data) : null;
}

export async function findOutstandingCheckouts(userId: string, intents: CheckoutIntent[]) {
  const { data, error } = await supabaseAdmin.from("billing_checkout_attempts").select(attemptFields)
    .eq("user_id", userId).in("intent", intents).is("provider_closed_at", null)
    .or("status.in.(creating,checkout_created),and(status.in.(expired,completed),provider_order_id.is.null,checkout_url.not.is.null)")
    .order("created_at", { ascending: false });
  if (error) throw new Error("Could not load checkout attempts");
  // Matches claim_billing_checkout_attempt: an attempt without a stored provider
  // checkout id cannot be reconciled, so it only counts until its original TTL.
  const now = Date.now();
  return z.array(attemptSchema).parse(data).filter(attempt => attempt.provider_checkout_id !== null ||
    (["creating", "checkout_created"].includes(attempt.status) && Date.parse(attempt.expires_at) > now));
}

export async function verifyOutstandingCheckout(attempt: Attempt): Promise<Verification> {
  const id = attempt.provider_checkout_id ?? legacyCheckoutId(attempt.checkout_url);
  if (!id) return { status: "pending" };
  return verifyCheckout({ userId: attempt.user_id, id, intent: attempt.intent, expectedRequestId: attempt.creem_request_id });
}

export async function finalizeVerifiedCredit(
  userId: string, pack: CreditPack, requestId: string, checkout: string, order: string,
  transaction: string | null, purchasedAt: string,
) {
  const { data, error } = await supabaseAdmin.rpc("finalize_creem_credit_checkout", {
    p_user_id: userId, p_request_id: requestId, p_pack: pack, p_checkout_id: checkout,
    p_order_id: order, p_transaction_id: transaction, p_purchased_at: purchasedAt, p_mode: deploymentCreemMode(),
  });
  if (error) throw new Error("Could not finalize credit checkout");
  return data;
}

export async function verifyCheckout({
  userId, id, expectedOrderId, expectedRequestId, intent,
}: {
  userId: string; id: string; expectedOrderId?: string; expectedRequestId?: string; intent?: CheckoutIntent;
}): Promise<Verification> {
  try {
    if (!checkoutId.safeParse(id).success) return { status: "rejected" };
    const mode = deploymentCreemMode();
    const checkout = await readCheckoutEvidence(id);
    if (!checkout || !metadataMatchesUser(checkout.metadata, userId) ||
      (expectedRequestId && checkout.request_id !== expectedRequestId)) return { status: "rejected" };

    const attempt = await findAttempt(checkout.request_id);
    const pack = checkout.metadata.credit_pack;
    const verifiedIntent = isCreditPack(pack) ? pack : "upgrade_pro";
    const product = verifiedIntent === "upgrade_pro" ? process.env.CREEM_PRODUCT_ID?.trim() : getCreditPackProductId(verifiedIntent);
    if (!product || providerId(checkout.product) !== product || (intent && verifiedIntent !== intent) ||
      (attempt && (attempt.user_id !== userId || attempt.intent !== verifiedIntent ||
        (attempt.provider_checkout_id && attempt.provider_checkout_id !== id) ||
        (attempt.provider_mode && attempt.provider_mode !== mode)))) return { status: "rejected" };

    if (verifiedIntent === "upgrade_pro") {
      if (!attempt || checkout.metadata.plan !== "pro" || checkout.metadata.product !== "text2task_pro") {
        return { status: "rejected" };
      }
    } else if (!attempt) {
      const secret = process.env.CREEM_WEBHOOK_SECRET?.trim();
      if (!secret || !matchesCreditCheckout({ userId, requestId: checkout.request_id, productId: product, pack: verifiedIntent },
        checkout.metadata.credit_checkout_proof, secret)) return { status: "rejected" };
    }

    const order = checkout.order;
    if (expectedOrderId && order?.id !== expectedOrderId) return { status: "rejected" };
    if (["expired", "failed"].includes(checkout.status) && !["paid", "pending", "processing"].includes(order?.status ?? "")) {
      if (attempt) {
        const { error } = await supabaseAdmin.rpc("close_creem_checkout", {
          p_user_id: userId, p_request_id: checkout.request_id, p_checkout_id: id, p_mode: mode,
        });
        if (error) return { status: "pending" };
      }
      return { status: "closed" };
    }

    // Creem's "pending" checkout is open only before it has a payment order.
    if (checkout.status === "pending" && !order && isCreemUrl(checkout.checkout_url)) {
      return { status: "open", url: checkout.checkout_url };
    }
    if (checkout.status !== "completed" || !order || order.status !== "paid" ||
      !order.amount_paid || (order.amount_due != null && order.amount_paid !== order.amount_due)) return { status: "pending" };
    const customer = providerId(checkout.customer) ?? providerId(order.customer);
    if (!customer || (order.customer && providerId(order.customer) !== customer) || providerId(order.product) !== product) {
      return { status: "rejected" };
    }

    const subscriptionId = providerId(checkout.subscription);
    if (verifiedIntent !== "upgrade_pro") {
      if (order.type !== "onetime" || subscriptionId || checkout.units !== 1 ||
        order.currency !== "USD" || order.amount !== CREDIT_PACKS[verifiedIntent].priceInCents) return { status: "rejected" };
      const transaction = await readPaidCheckoutTransaction(checkout);
      if (!transaction) return { status: "pending" };
      const result = await finalizeVerifiedCredit(userId, verifiedIntent, checkout.request_id,
        checkout.id, order.id, transaction.id, order.updated_at ?? order.created_at);
      if (result === "active" || result === "duplicate") return { status: "confirmed" };
      return { status: result === "refunded" ? "closed" : result === "rejected" ? "rejected" : "pending" };
    }

    if (order.type !== "recurring" || !subscriptionId) return { status: "rejected" };
    const [subscription, transaction] = await Promise.all([
      readSubscriptionEvidence(subscriptionId, customer, product),
      readPaidCheckoutTransaction(checkout),
    ]);
    if (!subscription || ((subscription.metadata?.user_id || subscription.metadata?.userId) && !metadataMatchesUser(subscription.metadata, userId))) {
      return { status: "rejected" };
    }
    if (["canceled", "expired", "paused"].includes(subscription.status)) {
      const { error } = await supabaseAdmin.rpc("close_creem_checkout", {
        p_user_id: userId, p_request_id: checkout.request_id, p_checkout_id: id, p_mode: mode,
      });
      return { status: error ? "pending" : "closed" };
    }
    if (!transaction || !["active", "paid", "scheduled_cancel"].includes(subscription.status) ||
      !subscription.current_period_start_date || !subscription.current_period_end_date) return { status: "pending" };

    const { data, error } = await supabaseAdmin.rpc("finalize_creem_pro_checkout", {
      p_user_id: userId, p_request_id: checkout.request_id, p_checkout_id: checkout.id, p_order_id: order.id,
      p_transaction_id: transaction.id, p_subscription_id: subscriptionId, p_customer_id: customer,
      p_product_id: product, p_mode: mode, p_paid_at: order.updated_at ?? order.created_at,
      p_state_at: subscription.updated_at, p_status: subscription.status,
      p_start: subscription.current_period_start_date, p_end: subscription.current_period_end_date,
      p_details: {
        ...readSnapshotDetails(subscription),
        ...(subscription.last_transaction == null && subscription.last_transaction_id === transaction.id
          ? { lastPaymentAmount: transaction.amount_paid, lastPaymentCurrency: transaction.currency } : {}),
      },
    });
    if (error || !["confirmed", "pending", "closed", "rejected"].includes(data)) return { status: "pending" };
    return { status: data };
  } catch {
    return { status: "pending" };
  }
}
