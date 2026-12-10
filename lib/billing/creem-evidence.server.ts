import "server-only";

import { z } from "zod";
import { creemMode, deploymentCreemMode, requestCreem } from "./creem-api.server";

export const checkoutId = z.string().regex(/^ch(?:k)?_[A-Za-z0-9_-]{1,160}$/);
export const orderId = z.string().regex(/^ord_[A-Za-z0-9_-]{1,160}$/);
const transactionId = z.string().regex(/^(?:tran|txn|tx)_[A-Za-z0-9_-]{1,160}$/);
const productId = z.string().regex(/^prod_[A-Za-z0-9_-]{1,160}$/);
const customerId = z.string().regex(/^cust_[A-Za-z0-9_-]{1,160}$/);
const subscriptionId = z.string().regex(/^sub_[A-Za-z0-9_-]{1,160}$/);
const providerObject = z.union([z.string(), z.object({ id: z.string(), mode: z.string().optional() })]);
const metadata = z.object({
  user_id: z.uuid().optional(),
  userId: z.uuid().optional(),
  plan: z.string().optional(),
  product: z.string().optional(),
  credit_pack: z.string().optional(),
  credit_checkout_proof: z.string().optional(),
});
const time = z.iso.datetime({ offset: true });
const minorAmount = z.number().int().nonnegative().max(2147483647);
const currency = z.string().regex(/^[A-Z]{3}$/);

const checkoutSchema = z.object({
  id: checkoutId,
  mode: z.string(),
  status: z.string(),
  product: providerObject,
  request_id: z.string().min(1).max(180),
  metadata,
  units: z.number().int().optional(),
  customer: providerObject.nullish(),
  subscription: providerObject.nullish(),
  checkout_url: z.string().nullish(),
  order: z.object({
    id: orderId, mode: z.string().optional(), product: providerObject, status: z.string(), type: z.string(),
    currency, amount: minorAmount, amount_paid: minorAmount.nullish(), amount_due: minorAmount.nullish(),
    transaction: providerObject.nullish(), customer: providerObject.nullish(), updated_at: time.nullish(), created_at: time,
  }).nullish(),
});

const transactionSchema = z.object({
  id: transactionId, mode: z.string(), type: z.string(), status: z.string(), currency,
  amount_paid: minorAmount.nullish(), refunded_amount: minorAmount.nullish(),
  order: providerObject.nullish(), subscription: providerObject.nullish(), customer: providerObject.nullish(),
});

const subscriptionSchema = z.object({
  id: subscriptionId, mode: z.string(), product: providerObject, customer: providerObject,
  status: z.string(), created_at: time, updated_at: time, metadata: metadata.nullish(),
  current_period_start_date: time.nullish(), current_period_end_date: time.nullish(),
  next_transaction_date: time.nullish(), last_transaction_id: transactionId.nullish(), last_transaction: transactionSchema.nullish(),
});

export type CreemCheckoutEvidence = z.infer<typeof checkoutSchema>;
type CreemSubscriptionEvidence = z.infer<typeof subscriptionSchema>;

export function providerId(value: z.infer<typeof providerObject> | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

export function metadataMatchesUser(value: z.infer<typeof metadata> | null | undefined, userId: string) {
  const refs = [value?.user_id, value?.userId].filter(Boolean);
  return refs.length > 0 && refs.every(ref => ref === userId);
}

function matchesMode(value: z.infer<typeof providerObject> | null | undefined, mode: string) {
  return typeof value !== "object" || !value?.mode || creemMode(value.mode) === mode;
}

export async function readCheckoutEvidence(id: string) {
  const mode = deploymentCreemMode();
  const checkout = checkoutSchema.parse(await requestCreem("checkouts?checkout_id=" + encodeURIComponent(id)));
  if (checkout.id !== id || creemMode(checkout.mode) !== mode ||
      ![checkout.product, checkout.customer, checkout.subscription, checkout.order?.product,
        checkout.order?.customer, checkout.order?.transaction].every(item => matchesMode(item, mode)) ||
      (checkout.order?.mode && creemMode(checkout.order.mode) !== mode)) return null;
  return checkout;
}

export async function readSubscriptionEvidence(id: string, customer: string, product: string) {
  const mode = deploymentCreemMode();
  const subscription = subscriptionSchema.parse(await requestCreem("subscriptions?subscription_id=" + encodeURIComponent(id)));
  if (subscription.id !== id || providerId(subscription.customer) !== customer ||
      providerId(subscription.product) !== product || !customerId.safeParse(customer).success ||
      !productId.safeParse(product).success || creemMode(subscription.mode) !== mode ||
      ![subscription.customer, subscription.product].every(item => matchesMode(item, mode))) return null;
  return subscription;
}

export async function readPaidCheckoutTransaction(checkout: CreemCheckoutEvidence) {
  const order = checkout.order;
  const id = providerId(order?.transaction);
  if (!order) return null;
  const mode = deploymentCreemMode();
  const recurring = order.type === "recurring";
  const customer = providerId(checkout.customer) ?? providerId(order.customer);
  const matchesPayment = (transaction: z.infer<typeof transactionSchema>) => {
    return creemMode(transaction.mode) === mode && providerId(transaction.order) === order.id &&
      providerId(transaction.customer) === customer &&
      providerId(transaction.subscription) === providerId(checkout.subscription) &&
      transaction.type === (recurring ? "invoice" : "payment") && transaction.currency === order.currency &&
      transaction.status === "paid" && !!transaction.amount_paid && transaction.amount_paid === order.amount_paid &&
      (transaction.refunded_amount ?? 0) === 0;
  };
  if (id && transactionId.safeParse(id).success) {
    const transaction = transactionSchema.parse(await requestCreem("transactions?transaction_id=" + encodeURIComponent(id)));
    return transaction.id === id && matchesPayment(transaction) ? transaction : null;
  }
  if (id) return null;
  const page = z.object({
    items: z.array(transactionSchema),
    pagination: z.object({ total_pages: z.number().int().nonnegative() }),
  }).parse(await requestCreem("transactions/search?order_id=" + encodeURIComponent(order.id)));
  if (page.pagination.total_pages > 1) return null;
  const matches = page.items.filter(matchesPayment);
  return matches.length === 1 ? matches[0] : null;
}

export function readSnapshotDetails(subscription: CreemSubscriptionEvidence) {
  const payment = subscription.last_transaction;
  const validPayment = payment && creemMode(payment.mode) === deploymentCreemMode() && payment.status === "paid" &&
    payment.type === "invoice" && providerId(payment.subscription) === subscription.id &&
    providerId(payment.customer) === providerId(subscription.customer);
  return {
    startedAt: subscription.created_at,
    nextChargeAt: subscription.next_transaction_date ?? null,
    lastPaymentAmount: validPayment ? payment.amount_paid ?? null : null,
    lastPaymentCurrency: validPayment && payment.amount_paid !== null && payment.amount_paid !== undefined
      ? payment.currency : null,
  };
}
