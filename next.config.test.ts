import { describe, expect, it } from "vitest";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";

import nextConfig from "./next.config";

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
