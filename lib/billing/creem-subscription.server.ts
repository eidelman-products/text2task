import "server-only";

import { z } from "zod";

const subscriptionSchema = z.object({
  id: z.string(),
  status: z.string(),
  customer: z.union([z.string(), z.object({ id: z.string() })]),
  current_period_end_date: z.string().nullish(),
  next_transaction_date: z.string().nullish(),
});

export type CreemSubscription = z.infer<typeof subscriptionSchema>;

function creemApiUrl(path: string) {
  const base = new URL(process.env.CREEM_API_BASE_URL ?? "https://api.creem.io");
  if (base.protocol !== "https:" || base.port || base.username || base.password ||
      !["api.creem.io", "test-api.creem.io"].includes(base.hostname)) {
    throw new Error("Billing provider is not configured");
  }
  return new URL("/v1/" + path, base.origin);
}

async function readCreemSubscription(path: string, body?: { mode: "immediate" }) {
  const apiKey = process.env.CREEM_API_KEY?.trim();
  if (!apiKey) throw new Error("Billing provider is not configured");
  const response = await fetch(creemApiUrl(path), {
    method: body ? "POST" : "GET",
    headers: { "x-api-key": apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("Billing provider did not confirm the subscription");
  return subscriptionSchema.parse(await response.json());
}

function verifyOwner(subscription: CreemSubscription, subscriptionId: string, customerId: string | null) {
  const providerCustomer = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
  if (subscription.id !== subscriptionId || (customerId && providerCustomer !== customerId)) {
    throw new Error("Billing subscription identity did not match");
  }
  return subscription;
}

export async function getCreemSubscription(subscriptionId: string, customerId: string | null) {
  const subscription = await readCreemSubscription("subscriptions?subscription_id=" + encodeURIComponent(subscriptionId));
  return verifyOwner(subscription, subscriptionId, customerId);
}

export async function cancelCreemSubscription(subscriptionId: string, customerId: string | null) {
  const subscription = await getCreemSubscription(subscriptionId, customerId);
  if (subscription.status === "canceled") return;
  const canceled = await readCreemSubscription("subscriptions/" + encodeURIComponent(subscriptionId) + "/cancel", { mode: "immediate" });
  if (verifyOwner(canceled, subscriptionId, customerId).status !== "canceled") {
    throw new Error("Billing provider did not confirm cancellation");
  }
}

export function subscriptionRenewalDate(provider: CreemSubscription | null, authenticatedPeriodEnd: unknown, now = Date.now()) {
  const candidates = provider
    ? [provider.current_period_end_date, provider.next_transaction_date]
    : [authenticatedPeriodEnd];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && Date.parse(candidate) > now) {
      return new Date(candidate).toISOString();
    }
  }
  return null;
}
