import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";

import configureNext from "./next.config";

const nextConfig = configureNext(PHASE_PRODUCTION_BUILD);

/*
  2026-08-26 -- Google Search Console reported a 404 for the legacy,
  unreferenced static-site path /index.html. Fixed with the FIRST and
  only redirects() entry in this project (no middleware.ts, no
  vercel.json redirect rules exist). This suite tests next.config.ts's
  own redirects() function directly -- the smallest-surface way to
  regression-protect a Next.js redirect without standing up a server --
  and proves the fix is scoped to exactly this one path with no
  side effects on unrelated routing.
*/

async function getRedirects() {
  if (typeof nextConfig.redirects !== "function") {
    throw new Error("next.config.ts must export a redirects() function.");
  }

  return nextConfig.redirects();
}

describe("next.config.ts redirects()", () => {
  it("redirects /index.html to / as a permanent redirect", async () => {
    const redirects = await getRedirects();
    const indexHtmlRedirect = redirects.find((r) => r.source === "/index.html");

    expect(indexHtmlRedirect).toBeDefined();
    expect(indexHtmlRedirect!.destination).toBe("/");
    expect(indexHtmlRedirect!.permanent).toBe(true);
  });

  it("the /index.html redirect destination is a single relative path, not a second hop through an absolute/external URL (no redirect chain)", async () => {
    const redirects = await getRedirects();
    const indexHtmlRedirect = redirects.find((r) => r.source === "/index.html");

    expect(indexHtmlRedirect!.destination).not.toMatch(/^https?:\/\//);
    // The destination itself must not be a path that ALSO appears as a
    // redirect source elsewhere in this config -- that would be a chain.
    expect(redirects.some((r) => r.source === indexHtmlRedirect!.destination)).toBe(false);
  });

  it("defines exactly one redirect rule -- this fix is scoped to /index.html only, no unrelated redirects were introduced", async () => {
    const redirects = await getRedirects();
    expect(redirects).toHaveLength(1);
    expect(redirects[0].source).toBe("/index.html");
  });

  it("does not redirect an unrelated, arbitrary unknown path (legitimate 404 behavior for other URLs is preserved)", async () => {
    const redirects = await getRedirects();
    const unrelatedMatch = redirects.find(
      (r) => r.source === "/some-arbitrary-unknown-page"
    );

    expect(unrelatedMatch).toBeUndefined();
  });

  it("does not redirect the homepage itself, the actual canonical destination (no self-redirect / no loop)", async () => {
    const redirects = await getRedirects();
    const homepageMatch = redirects.find((r) => r.source === "/");

    expect(homepageMatch).toBeUndefined();
  });

  it("does not redefine or touch image remote-pattern configuration (unrelated Next.js config is untouched)", () => {
    expect(nextConfig.images?.remotePatterns).toEqual([
      { protocol: "https", hostname: "logo.clearbit.com" },
    ]);
  });
});

describe("next.config.ts security headers", () => {
  async function getHeaders(url: string) {
    return (await unstable_getResponseFromNextConfig({ url, nextConfig })).headers;
  }

  it("adds the baseline on ordinary pages and leaves CSP unset", async () => {
    const headers = await getHeaders("/reset-password");
    expect(headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
    expect(headers.has("Content-Security-Policy")).toBe(false);
    expect(headers.has("Content-Security-Policy-Report-Only")).toBe(false);
  });

  it.each(["/share", "/share/public-id", "/api/share/public-id/resources/file-ref"])(
    "leaves the Share-specific frame and privacy policies in charge for %s",
    async (url) => {
      const headers = await getHeaders(url);
      expect(headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
      expect(headers.has("X-Frame-Options")).toBe(false);
      expect(headers.has("Permissions-Policy")).toBe(false);
      expect(headers.has("Referrer-Policy")).toBe(false);
      expect(headers.has("X-Content-Type-Options")).toBe(false);
    }
  );

  it.each(["/homepage-demo/review", "/homepage-demo/review/", "/api/homepage-demo/review"])(
    "adds frame protection without duplicating Demo Review privacy headers for %s",
    async (url) => {
      const headers = await getHeaders(url);
      expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
      expect(headers.has("Referrer-Policy")).toBe(false);
      expect(headers.has("X-Content-Type-Options")).toBe(false);
    }
  );
});

describe("next.config.ts local development startup guard", () => {
  const productionSupabaseUrl = "https://yvtomzcjifjlnjwgeutf.supabase.co";
  const liveCreemUrl = "https://api.creem.io/v1";

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("CI", undefined);
    vi.stubEnv("ALLOW_PRODUCTION_IN_DEV", undefined);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://lbznpuxfwgwjaprdnljv.supabase.co");
    vi.stubEnv("CREEM_API_BASE_URL", "https://test-api.creem.io/v1");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([productionSupabaseUrl, "https://YVTOMZCJIFJLNJWGEUTF.supabase.co./rest/v1"])(
    "blocks the production Supabase host in %s",
    (url) => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
      expect(() => configureNext(PHASE_DEVELOPMENT_SERVER)).toThrow(/NEXT_PUBLIC_SUPABASE_URL points to production/);
    }
  );

  it("allows staging Supabase and the Creem test API", () => {
    expect(configureNext(PHASE_DEVELOPMENT_SERVER)).toBe(nextConfig);
  });

  it("allows a trailing slash on the Creem test API URL", () => {
    vi.stubEnv("CREEM_API_BASE_URL", "https://test-api.creem.io/v1/");
    expect(configureNext(PHASE_DEVELOPMENT_SERVER)).toBe(nextConfig);
  });

  it.each([
    ["live Creem", liveCreemUrl],
    ["a missing URL", undefined],
    ["a misleading URL", "https://test-api.creem.io@api.creem.io/v1"],
  ])("blocks %s", (_, url) => {
    vi.stubEnv("CREEM_API_BASE_URL", url);
    expect(() => configureNext(PHASE_DEVELOPMENT_SERVER)).toThrow(/Set CREEM_API_BASE_URL to https:\/\/test-api\.creem\.io\/v1/);
  });

  it("allows the exact override and warns about both unsafe settings", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", productionSupabaseUrl);
    vi.stubEnv("CREEM_API_BASE_URL", liveCreemUrl);
    vi.stubEnv("ALLOW_PRODUCTION_IN_DEV", "1");

    expect(configureNext(PHASE_DEVELOPMENT_SERVER)).toBe(nextConfig);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/DEV SAFETY WARNING.*ALLOW_PRODUCTION_IN_DEV=1.*NEXT_PUBLIC_SUPABASE_URL.*CREEM_API_BASE_URL/)
    );
  });

  it("rejects a truthy override other than 1", () => {
    vi.stubEnv("CREEM_API_BASE_URL", liveCreemUrl);
    vi.stubEnv("ALLOW_PRODUCTION_IN_DEV", "true");
    expect(() => configureNext(PHASE_DEVELOPMENT_SERVER)).toThrow(/Local development startup blocked/);
  });

  it.each([
    ["VERCEL", "1"],
    ["VERCEL_ENV", "production"],
    ["VERCEL_ENV", "preview"],
    ["CI", "true"],
    ["CI", "1"],
    ["NODE_ENV", "production"],
  ])("skips the guard with %s=%s", (name, value) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv(name, value);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", productionSupabaseUrl);
    vi.stubEnv("CREEM_API_BASE_URL", undefined);

    expect(configureNext(PHASE_DEVELOPMENT_SERVER)).toBe(nextConfig);
    expect(warn).not.toHaveBeenCalled();
  });

  it("skips the guard during the production build phase", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", productionSupabaseUrl);
    vi.stubEnv("CREEM_API_BASE_URL", undefined);
    expect(configureNext(PHASE_PRODUCTION_BUILD)).toBe(nextConfig);
  });
});
