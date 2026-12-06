import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), ensureUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/lib/supabase/ensureUser", () => ({ ensureUser: mocks.ensureUser }));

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
  fetchMock.mockReset().mockResolvedValue(Response.json({ checkout_url: "https://checkout.creem.io/test" }));
  mocks.getUser.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.ensureUser.mockReset().mockResolvedValue(user);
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
  expect(await response.json()).toEqual({ url: "https://checkout.creem.io/test" });
});
