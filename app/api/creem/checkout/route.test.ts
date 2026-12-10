import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as continueBilling } from "@/app/api/billing/continue/route";
import {
  PRO_PURCHASE_INTENT_COOKIE_NAME,
  PRO_PURCHASE_INTENT_VALUE,
} from "@/lib/billing/pro-purchase-intent";
import { POST as startCheckout } from "./route";

const { createClient, getOrCreateProCheckout } = vi.hoisted(() => ({
  createClient: vi.fn(),
  getOrCreateProCheckout: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/billing/get-or-create-pro-checkout", () => ({
  getOrCreateProCheckout,
}));

const user = { id: "user-id", email: "customer@example.test" };
const productionOrigin = "https://www.text2task.com";

function checkoutRequest(origin?: string, requestOrigin = productionOrigin) {
  return new NextRequest(`${requestOrigin}/api/creem/checkout`, {
    method: "POST",
    headers: origin === undefined ? undefined : { origin },
  });
}

function continueRequest(origin?: string, requestOrigin = productionOrigin) {
  const headers = new Headers({
    cookie: `${PRO_PURCHASE_INTENT_COOKIE_NAME}=${PRO_PURCHASE_INTENT_VALUE}`,
  });
  if (origin !== undefined) headers.set("origin", origin);
  return new NextRequest(`${requestOrigin}/api/billing/continue`, { headers });
}

function expectReturnOrigin(origin: string) {
  expect(getOrCreateProCheckout).toHaveBeenLastCalledWith({
    user,
    successUrl: `${origin}/dashboard/billing?checkout=success`,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("VERCEL_URL", undefined);
  vi.stubEnv("VERCEL_BRANCH_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
  vi.stubEnv("PORT", undefined);
  createClient.mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  });
  getOrCreateProCheckout.mockResolvedValue({
    status: "checkout_ready",
    checkoutUrl: "https://checkout.example.test/session",
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Creem return URL", () => {
  it.each([
    "https://text2task.com.evil.com",
    "https://eviltext2task.com",
    "http://text2task.com",
    "https://text2task.com:444",
    "null",
    undefined,
  ])("ignores unapproved Origin %s for billing GET and rejects it for checkout POST", async (origin) => {
    expect((await startCheckout(checkoutRequest(origin))).status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
    expect(getOrCreateProCheckout).not.toHaveBeenCalled();

    expect((await continueBilling(continueRequest(origin))).status).toBe(307);
    expectReturnOrigin(productionOrigin);
  });

  it.each([productionOrigin, "https://text2task.com"])(
    "allows production Origin %s and returns to the canonical hostname",
    async (origin) => {
      vi.stubEnv("VERCEL_ENV", "production");
      vi.stubEnv("VERCEL_URL", "deployment.vercel.app");
      vi.stubEnv("VERCEL_BRANCH_URL", "branch-alias.vercel.app");
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://other.example.test");

      expect((await startCheckout(checkoutRequest(origin))).status).toBe(200);
      expectReturnOrigin(productionOrigin);
    }
  );

  it.each(["deployment.vercel.app", "branch-alias.vercel.app"])("uses %s on Vercel Preview", async (host) => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "deployment.vercel.app");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", productionOrigin);
    vi.stubEnv("VERCEL_BRANCH_URL", "branch-alias.vercel.app");
    const preview = "https://" + host;
    const lookalike = "https://branch-alias-lookalike.vercel.app";
    expect((await startCheckout(checkoutRequest(lookalike, lookalike))).status).toBe(403);

    expect((await startCheckout(checkoutRequest(productionOrigin))).status).toBe(403);
    expect((await startCheckout(checkoutRequest(preview, preview))).status).toBe(200);
    expectReturnOrigin(preview);
    expect((await continueBilling(continueRequest(undefined, preview))).status).toBe(307);
    expectReturnOrigin(preview);
    await continueBilling(continueRequest(preview, lookalike));
    expectReturnOrigin("https://deployment.vercel.app");
  });

  it("uses the configured HTTPS site origin when the preview host is unavailable", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "deployment.vercel.app/invalid-path");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.example.test/");

    vi.stubEnv("VERCEL_BRANCH_URL", "branch-alias.vercel.app:443");
    expect((await startCheckout(checkoutRequest("https://preview.example.test"))).status).toBe(403);
    await continueBilling(continueRequest());
    expectReturnOrigin("https://preview.example.test");
  });

  it("falls back to production when no preview origin is configured", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await continueBilling(continueRequest());
    expectReturnOrigin(productionOrigin);
  });

  it("uses the exact localhost port during local development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PORT", "4300");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    const local = "http://localhost:4300";

    expect((await startCheckout(checkoutRequest("http://localhost:3000"))).status).toBe(403);
    expect((await startCheckout(checkoutRequest(local, local))).status).toBe(200);
    expectReturnOrigin(local);
    expect((await continueBilling(continueRequest())).status).toBe(307);
    expectReturnOrigin(local);
  });

  it("uses the default localhost port if local development has no configured port", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await continueBilling(continueRequest())).status).toBe(307);
    expectReturnOrigin("http://localhost:3000");
  });
});
