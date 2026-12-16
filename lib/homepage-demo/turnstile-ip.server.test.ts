import { afterEach, expect, it, vi } from "vitest";
import { createHomepageDemoPublicExtractBootstrap, resolveHomepageDemoPublicExtractIdentity } from "./public-extract-identity.server";
import { verifyHomepageDemoChallenge } from "./challenge-verification.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("sends the exact trusted address to Siteverify and only a /64 HMAC to admission", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("TEXT2TASK_HOMEPAGE_DEMO_IDENTITY_HMAC_SECRET_V1", Buffer.alloc(32, 42).toString("base64url"));
  vi.stubEnv("HOMEPAGE_DEMO_TURNSTILE_SECRET_KEY", "fixture");
  vi.stubEnv("HOMEPAGE_DEMO_TURNSTILE_ALLOWED_HOSTNAMES", "example.test");
  const bootstrap = createHomepageDemoPublicExtractBootstrap();
  const resolve = (ip: string) => resolveHomepageDemoPublicExtractIdentity({
    ...bootstrap,
    sessionCookie: bootstrap.cookiesToSet[0].value,
    deviceCookie: bootstrap.cookiesToSet[1].value,
    headers: new Headers({ "x-vercel-forwarded-for": ip, "x-forwarded-for": "8.8.8.8" }),
  });
  const ip = "2606:4700:4700::1111";
  const { identity, remoteIp } = resolve(ip);
  expect(identity.ipIdentityDigest).toMatch(/^v1:[0-9a-f]{64}$/);
  expect(identity.ipIdentityDigest).toBe(resolve("2606:4700:4700::1112").identity.ipIdentityDigest);
  expect(JSON.stringify(identity)).not.toContain(ip);
  expect(() => resolve("1.1.1.1,8.8.8.8")).toThrow();
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ success: false }));
  vi.stubGlobal("fetch", fetchMock);
  await verifyHomepageDemoChallenge({ token: "fixture", remoteIp });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).remoteip).toBe(ip);
});
