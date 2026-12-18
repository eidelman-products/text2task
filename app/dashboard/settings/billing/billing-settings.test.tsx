// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { BillingSettings } from "./billing-settings";

const subscription = {
  email: "person@example.com", plan: "pro", source: "paid", subscription_status: "active",
  renews_at: "2026-12-29T12:00:00Z", access_ends_at: null, started_at: "2026-04-30T12:00:00Z",
  last_payment_amount: 1290, last_payment_currency: "USD", will_end: false, has_billing_portal: true,
};
const usage = {
  plan: "pro", source: "paid", used: 6, allowance: 300, resetAt: "2026-12-29T12:00:00Z",
  creditBalance: 0, nearestExpiry: null, actionsLeft: 294,
};

function mockApi(sub: Record<string, unknown>, ai: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/billing/subscription") ? sub : url.includes("/api/billing/ai-usage") ? ai : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
}

describe("Settings › Plan & billing", () => {
  beforeEach(() => window.history.replaceState(null, "", "/dashboard/settings/billing"));
  afterEach(() => vi.unstubAllGlobals());

  it("replaces a failed initial load with a working retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes("/api/billing/subscription")
        ? new Response("{}", { status: 503 }) : Response.json(usage)));
    render(<BillingSettings />);
    expect(await screen.findByText("Could not load your plan.")).toBeVisible();
    expect(screen.queryByText("Loading your plan…")).toBeNull();
    mockApi(subscription, usage);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Buy more actions" })).toBeVisible();
  });

  it.each([
    ["Free", { ...subscription, plan: "free", source: "free", subscription_status: null, renews_at: null,
      started_at: null, last_payment_amount: null, last_payment_currency: null, has_billing_portal: false },
    { ...usage, plan: "free", source: "free", allowance: 30, resetAt: null, actionsLeft: 24 }],
    ["paid Pro", subscription, usage],
    ["complimentary Pro", { ...subscription, source: "complimentary", subscription_status: null, renews_at: null,
      started_at: null, last_payment_amount: null, last_payment_currency: null, has_billing_portal: false },
    { ...usage, source: "complimentary", resetAt: "2027-01-01T00:00:00Z" }],
  ])("shows both credit packs for %s", async (_, sub, ai) => {
    mockApi(sub, ai);
    render(<BillingSettings />);
    expect(await screen.findByRole("heading", { name: "Buy more actions" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy 100 actions · $5" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Buy 300 actions · $12" })).toBeVisible();
    expect(screen.getByText("Best value")).toBeVisible();
  });

  it("keeps the payment check state and Check again after a Creem return", async () => {
    mockApi(subscription, usage);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes("/api/billing/confirm") ? { status: "pending" }
        : url.includes("/api/billing/subscription") ? subscription : usage;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    window.history.replaceState(null, "", "/dashboard/settings/billing?checkout=success&checkout_id=ch_1&order_id=ord_1");
    render(<BillingSettings />);
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Checking your payment…");
    expect(fetchMock).toHaveBeenCalledWith("/api/billing/confirm", expect.objectContaining({
      method: "POST", body: JSON.stringify({ kind: "pro", checkoutId: "ch_1", orderId: "ord_1" }),
    }));
    expect(window.location.search).toBe("");
  });
});
