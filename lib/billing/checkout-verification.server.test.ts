import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/billing/confirm/route";
import { getOrCreateProCheckout } from "./get-or-create-pro-checkout";

const { rpc, from, getUser } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), getUser: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc, from } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser } }) }));

const userId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const lookup = vi.fn();
const origin = "https://billing-preview.vercel.app";
const fetchMock = vi.fn<typeof fetch>();
const now = new Date().toISOString();
const periodEnd = new Date(Date.now() + 86_400_000).toISOString();

function checkout() {
  return {
    id: "ch_fixture", mode: "test", status: "completed", product: "prod_pro",
    request_id: "billing-fixture", units: 1, subscription: "sub_fixture", customer: "cust_fixture",
    metadata: { user_id: userId, plan: "pro", product: "text2task_pro" },
    checkout_url: "https://checkout.creem.io/ch_fixture",
    order: {
      id: "ord_fixture", mode: "test", product: "prod_pro", status: "paid", type: "recurring",
      currency: "USD", amount: 1290, amount_paid: 1290, customer: "cust_fixture",
      transaction: "tran_fixture", created_at: now,
    },
  };
}

const attempt = {
  user_id: userId, intent: "upgrade_pro", status: "checkout_created", creem_request_id: "billing-fixture",
  provider_checkout_id: "ch_fixture", provider_mode: "test", checkout_url: checkout().checkout_url,
  expires_at: new Date(Date.now() - 3_600_000).toISOString(),
};
const transaction = {
  id: "tran_fixture", order: "ord_fixture", mode: "test", type: "invoice", status: "paid", currency: "USD",
  amount_paid: 1290, refunded_amount: 0, customer: "cust_fixture", subscription: "sub_fixture",
};
const subscription = {
  id: "sub_fixture", mode: "test", product: "prod_pro", customer: "cust_fixture", status: "active",
  created_at: now, updated_at: now, current_period_start_date: now,
  current_period_end_date: periodEnd, next_transaction_date: periodEnd, last_transaction: transaction,
  metadata: { user_id: userId },
};
const entitlement = {
  plan: "free", source: "free", renewsAt: null, accessEndsAt: null, status: null, willEnd: false,
  startedAt: null, lastPaymentAmount: null, lastPaymentCurrency: null, customerId: null, subscriptionId: null, mode: null,
};

function request(body: object, source = origin) {
  return new NextRequest(origin + "/api/billing/confirm", {
    method: "POST", body: JSON.stringify(body), headers: { origin: source, "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_BRANCH_URL", "billing-preview.vercel.app");
  vi.stubEnv("CREEM_API_BASE_URL", "https://test-api.creem.io/v1");
  vi.stubEnv("CREEM_API_KEY", "fake-test-key");
  vi.stubEnv("CREEM_PRODUCT_ID", "prod_pro");
  vi.stubEnv("CREEM_CREDITS_100_PRODUCT_ID", "prod_pack");
  vi.stubGlobal("fetch", fetchMock);
  getUser.mockReset().mockResolvedValue({ data: { user: { id: userId } } });
  rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "resolve_billing_entitlement" ? entitlement : "confirmed",
  }));
  lookup.mockReset().mockResolvedValue({ data: attempt });
  from.mockReset().mockReturnValue({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    maybeSingle: lookup, order: vi.fn().mockResolvedValue({ data: [attempt] }),
  });
  fetchMock.mockReset().mockImplementation(async url => {
    const path = new URL(String(url)).pathname;
    if (path === "/v1/checkouts") return Response.json(checkout());
    if (path === "/v1/transactions") return Response.json(transaction);
    if (path === "/v1/subscriptions") return Response.json(subscription);
    throw new Error("Unexpected provider path");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("authenticated checkout recovery", () => {
  it("checks exact provider payment and period evidence before calling the shared Pro finalizer", async () => {
    const response = await POST(request({ checkoutId: "ch_fixture", orderId: "ord_fixture" }));
    expect(await response.json()).toEqual({ status: "confirmed" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("finalize_creem_pro_checkout", expect.objectContaining({
      p_user_id: userId, p_request_id: attempt.creem_request_id, p_mode: "test",
      p_order_id: "ord_fixture", p_transaction_id: "tran_fixture", p_subscription_id: "sub_fixture",
      p_start: now, p_end: periodEnd,
    }));
  });

  it("rejects a different origin or missing authenticated session before reaching Creem", async () => {
    expect((await POST(request({ checkoutId: "ch_fixture" }, "https://other.example"))).status).toBe(403);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await POST(request({ checkoutId: "ch_fixture" }))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["identity", "mode", "order", "attempt"])("rejects a mismatched %s", async mismatch => {
    const payment = checkout();
    if (mismatch === "identity") payment.metadata.user_id = otherId;
    if (mismatch === "mode") payment.mode = "prod";
    if (mismatch === "attempt") lookup.mockResolvedValueOnce({ data: { ...attempt, user_id: otherId } });
    fetchMock.mockResolvedValueOnce(Response.json(payment));
    const response = await POST(request({ checkoutId: "ch_fixture", orderId: mismatch === "order" ? "ord_other" : "ord_fixture" }));
    expect(await response.json()).toEqual({ status: "rejected" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["unpaid", "processing", "outage"])("keeps a %s checkout pending", async state => {
    const payment = checkout();
    if (state === "unpaid") payment.order.status = "pending";
    if (state === "processing") payment.status = "processing";
    fetchMock.mockResolvedValueOnce(state === "outage" ? new Response(null, { status: 503 }) : Response.json(payment));
    const response = await POST(request({ checkoutId: "ch_fixture" }));
    expect(await response.json()).toEqual({ status: "pending" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("verifies a one-time purchase and calls the credit transaction with the durable pack", async () => {
    const payment = checkout();
    const credit = {
      ...payment, product: "prod_pack", subscription: null,
      metadata: { user_id: userId, credit_pack: "credits_100" },
      order: { ...payment.order, product: "prod_pack", type: "onetime", amount: 500, amount_paid: 500 },
    };
    lookup.mockResolvedValueOnce({ data: { ...attempt, intent: "credits_100" } });
    fetchMock.mockResolvedValueOnce(Response.json(credit)).mockResolvedValueOnce(Response.json({
      ...transaction, type: "payment", amount_paid: 500, subscription: null,
    }));
    rpc.mockResolvedValueOnce({ data: "active" });
    const response = await POST(request({ checkoutId: "ch_fixture" }));
    expect(await response.json()).toEqual({ status: "confirmed" });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("finalize_creem_credit_checkout", expect.objectContaining({
      p_user_id: userId, p_order_id: "ord_fixture", p_transaction_id: "tran_fixture", p_pack: "credits_100",
    }));
  });
});

describe("repeat Upgrade", () => {
  const input = { user: { id: userId, email: "fixture@example.test" }, successUrl: origin + "/dashboard/billing?checkout=success" };

  it("reconciles completed checkouts without calling the create API", async () => {
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "already_pro" });
    expect(rpc).not.toHaveBeenCalledWith("claim_billing_checkout_attempt", expect.anything());
    expect(fetchMock.mock.calls.every(call => call[1]?.method === "GET")).toBe(true);
  });

  it("uses the current Creem URL only when Creem confirms checkout is open", async () => {
    const open = { ...checkout(), status: "pending", order: null, checkout_url: "https://checkout.creem.io/fresh" };
    fetchMock.mockResolvedValueOnce(Response.json(open));
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "checkout_ready", checkoutUrl: open.checkout_url });
  });

  it("does not reuse a URL or claim a second checkout while Creem reports processing", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...checkout(), status: "processing" }));
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "creation_in_progress" });
    expect(rpc).not.toHaveBeenCalledWith("claim_billing_checkout_attempt", expect.anything());
  });

  function outstanding(rows: object[]) {
    from.mockReturnValue({
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: lookup, order: vi.fn().mockResolvedValue({ data: rows }),
    });
  }

  function freshCheckout() {
    rpc.mockImplementation(async (name: string) => {
      if (name === "resolve_billing_entitlement") return { data: entitlement };
      if (name === "claim_billing_checkout_attempt") return { data: [{
        attempt_id: "33333333-3333-4333-8333-333333333333", creem_request_id: "billing-fresh", checkout_url: null,
        status: "creating", lease_token: "44444444-4444-4444-8444-444444444444", should_create_checkout: true,
        expires_at: periodEnd,
      }] };
      return { data: true };
    });
    fetchMock.mockImplementation(async (url, init) => {
      if (new URL(String(url)).pathname === "/v1/checkouts" && init?.method === "POST") {
        return Response.json({ id: "ch_fresh", mode: "test", checkout_url: "https://checkout.creem.io/ch_fresh" });
      }
      throw new Error("Unexpected provider call");
    });
  }

  const expired = new Date(Date.now() - 31 * 60_000).toISOString();

  it("replaces a main-style attempt without a checkout id once its 30-minute TTL has passed", async () => {
    outstanding([{ ...attempt, provider_checkout_id: null, provider_mode: null, expires_at: expired }]);
    freshCheckout();
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "checkout_ready", checkoutUrl: "https://checkout.creem.io/ch_fresh" });
    expect(rpc).toHaveBeenCalledWith("record_creem_checkout", expect.objectContaining({ p_checkout_id: "ch_fresh" }));
  });

  it("replaces a timed-out create that never returned a checkout id once its 30-minute TTL has passed", async () => {
    outstanding([{ ...attempt, status: "creating", provider_checkout_id: null, provider_mode: null, checkout_url: null, expires_at: expired }]);
    freshCheckout();
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "checkout_ready", checkoutUrl: "https://checkout.creem.io/ch_fresh" });
  });

  it("keeps a timed-out create in progress until its TTL passes", async () => {
    outstanding([{ ...attempt, status: "creating", provider_checkout_id: null, provider_mode: null, checkout_url: null, expires_at: periodEnd }]);
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "creation_in_progress" });
    expect(rpc).not.toHaveBeenCalledWith("claim_billing_checkout_attempt", expect.anything());
  });

  it("reconciles an attempt with a stored checkout id even after its TTL and never opens a second checkout while payment is uncertain", async () => {
    outstanding([{ ...attempt, expires_at: expired }]);
    fetchMock.mockResolvedValueOnce(Response.json({ ...checkout(), status: "completed", order: { ...checkout().order, status: "pending" } }));
    expect(await getOrCreateProCheckout(input)).toEqual({ status: "creation_in_progress" });
    expect(rpc).not.toHaveBeenCalledWith("claim_billing_checkout_attempt", expect.anything());
    expect(fetchMock.mock.calls.every(call => call[1]?.method !== "POST")).toBe(true);
  });
});
