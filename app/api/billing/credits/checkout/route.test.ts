import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser: mocks.getUser } }) }));

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: mocks.rpc, from: mocks.from } }));
import { POST } from "./route";

const user = { id: "11111111-1111-4111-8111-111111111111", email: "buyer@example.test" };
const fetchMock = vi.fn<typeof fetch>();
const origin = "https://text2task-preview.vercel.app";

function request(body: unknown, source = origin) {
  return new NextRequest("https://text2task-preview.vercel.app/api/billing/credits/checkout", {
    method: "POST",
    headers: { origin: source, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_URL", "text2task-preview.vercel.app");
  vi.stubEnv("CREEM_CREDITS_100_PRODUCT_ID", "prod_pack100");
  vi.stubEnv("CREEM_CREDITS_300_PRODUCT_ID", "prod_pack300");
  vi.stubEnv("CREEM_PRODUCT_ID", "prod_subscription");
  vi.stubEnv("CREEM_API_BASE_URL", "https://test-api.creem.io/v1");
  vi.stubEnv("CREEM_API_KEY", "test-fake");
  vi.stubEnv("CREEM_WEBHOOK_SECRET", "test-fake-webhook");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(Response.json({
    id: "ch_created", mode: "test", checkout_url: "https://checkout.creem.io/test",
  }));
  mocks.rpc.mockReset()
    .mockResolvedValueOnce({ data: { plan: "free", source: "free", renewsAt: null, accessEndsAt: null,
      startedAt: null, lastPaymentAmount: null, lastPaymentCurrency: null, status: null, willEnd: false,
      customerId: null, subscriptionId: null, mode: null } })
    .mockResolvedValueOnce({ data: [{ attempt_id: "attempt", lease_token: "lease",
      creem_request_id: "billing-request", should_create_checkout: true }] })
    .mockResolvedValueOnce({ data: true });
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), order: vi.fn().mockResolvedValue({ data: [] }),
  };
  mocks.from.mockReset().mockReturnValue(query);
  mocks.getUser.mockReset().mockResolvedValue({ data: { user }, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("requires an allowed Origin and a signed-in user", async () => {
  expect((await POST(request({ pack: "credits_100" }, "https://other.example"))).status).toBe(403);
  mocks.getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await POST(request({ pack: "credits_100" }))).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects an unknown pack or any client-supplied product id", async () => {
  expect((await POST(request({ pack: "prod_subscription" }))).status).toBe(400);
  expect((await POST(request({ pack: "credits_100", product_id: "prod_subscription" }))).status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("creates a one-item checkout with authenticated metadata and a canonical Preview return URL", async () => {
  const response = await POST(request({ pack: "credits_300" }));
  expect(response.status).toBe(200);
  const call = fetchMock.mock.calls[0];
  expect(call[0]).toBe("https://test-api.creem.io/v1/checkouts");
  expect(typeof call[1]?.body).toBe("string");
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({
    product_id: "prod_pack300", units: 1, success_url: origin + "/dashboard/billing?credits=success",
    metadata: { user_id: user.id, credit_pack: "credits_300", credit_checkout_proof: expect.stringMatching(/^[a-f0-9]{64}$/) },
  });
  expect(mocks.rpc).toHaveBeenLastCalledWith("record_creem_checkout", expect.objectContaining({
    p_checkout_id: "ch_created", p_mode: "test",
  }));
  expect(await response.json()).toEqual({ url: "https://checkout.creem.io/test" });
});
