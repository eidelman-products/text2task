import { afterEach, expect, it, vi } from "vitest";
import { cancelCreemSubscription, getCreemSubscription, subscriptionRenewalDate } from "./creem-subscription.server";

const paidSubscription = {
  id: "sub_demo", status: "active", customer: { id: "cust_demo" },
  current_period_end_date: "2026-12-29T11:58:38.000Z",
  next_transaction_date: "2026-12-29T11:58:38.000Z",
};
const now = Date.parse("2026-12-09T12:00:00Z");

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("prefers the real Creem period to a month boundary and accepts a signed webhook period without a live response", () => {
  expect(subscriptionRenewalDate(paidSubscription, "2027-01-01T00:00:00Z", now))
    .toBe("2026-12-29T11:58:38.000Z");
  expect(subscriptionRenewalDate(null, paidSubscription.current_period_end_date, now))
    .toBe("2026-12-29T11:58:38.000Z");
  expect(subscriptionRenewalDate(null, null, now)).toBeNull();
});

it("checks the provider customer before canceling and treats an already canceled subscription as success", async () => {
  vi.stubEnv("CREEM_API_BASE_URL", "https://test-api.creem.io/v1");
  vi.stubEnv("CREEM_API_KEY", "mock");
  const provider = vi.fn().mockImplementation(async () => Response.json({ ...paidSubscription, status: "canceled" }));
  vi.stubGlobal("fetch", provider);
  await expect(getCreemSubscription("sub_demo", "another_customer")).rejects.toThrow(/identity/i);
  await expect(cancelCreemSubscription("sub_demo", "cust_demo")).resolves.toBeUndefined();
  expect(provider.mock.calls.map(([url]) => String(url))).toEqual([
    "https://test-api.creem.io/v1/subscriptions?subscription_id=sub_demo",
    "https://test-api.creem.io/v1/subscriptions?subscription_id=sub_demo",
  ]);
});
