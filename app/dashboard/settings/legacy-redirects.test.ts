import { beforeEach, describe, expect, it, vi } from "vitest";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error("NEXT_REDIRECT " + url);
  }),
}));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

import LegacyBillingPage from "../billing/page";
import LegacyProfilePage from "../profile/page";
import { settingsRedirectTarget } from "@/lib/dashboard/settings-redirect";

async function redirectedTo(page: typeof LegacyBillingPage, searchParams: Record<string, string | string[] | undefined>) {
  await expect(page({ searchParams: Promise.resolve(searchParams) })).rejects.toThrow("NEXT_REDIRECT");
  expect(redirectMock).toHaveBeenCalledTimes(1);
  return redirectMock.mock.calls[0][0];
}

describe("retired Account center and Billing URLs", () => {
  beforeEach(() => {
    redirectMock.mockClear();
  });

  it("sends /dashboard/profile to Settings › Account", async () => {
    expect(await redirectedTo(LegacyProfilePage, {})).toBe("/dashboard/settings");
  });

  it("sends /dashboard/billing to Settings › Plan & billing", async () => {
    expect(await redirectedTo(LegacyBillingPage, {})).toBe("/dashboard/settings/billing");
  });

  it("passes a Creem Pro return through unchanged", async () => {
    const creemReturn = {
      checkout: "success",
      checkout_id: "ch_4Xyz",
      order_id: "ord_9Abc",
      customer_id: "cust_1",
      subscription_id: "sub_1",
      product_id: "prod_1",
      request_id: "req 1",
      signature: "a+b/c=d&e",
    };
    const target = await redirectedTo(LegacyBillingPage, creemReturn);
    const url = new URL(target, "https://app.example");
    expect(url.pathname).toBe("/dashboard/settings/billing");
    expect(Object.fromEntries(url.searchParams)).toEqual(creemReturn);
    expect([...url.searchParams.keys()]).toEqual(Object.keys(creemReturn));
  });

  it.each([
    [{ credits: "success", checkout_id: "ch_2", order_id: "ord_2" }],
    [{ checkout_status: "pending" }],
    [{ checkout_error: "intent_expired" }],
    [{ checkout_error: "checkout_unavailable" }],
  ])("keeps the billing return state %o", async (params) => {
    const url = new URL(await redirectedTo(LegacyBillingPage, params), "https://app.example");
    expect(url.pathname).toBe("/dashboard/settings/billing");
    expect(Object.fromEntries(url.searchParams)).toEqual(params);
  });

  it("keeps repeated keys and drops nothing", () => {
    const url = new URL(settingsRedirectTarget("/dashboard/settings/billing", { a: ["1", "2"], b: "", c: undefined }), "https://x.test");
    expect(url.searchParams.getAll("a")).toEqual(["1", "2"]);
    expect(url.searchParams.get("b")).toBe("");
    expect(url.searchParams.has("c")).toBe(false);
  });
});
