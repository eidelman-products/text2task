import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const PRODUCTION_SUPABASE_HOST = "yvtomzcjifjlnjwgeutf.supabase.co";
const CREEM_TEST_API_BASE_URL = "https://test-api.creem.io/v1";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "Strict-Transport-Security", value: "max-age=31536000" }],
      },
      {
        // Share pages and streamed resources already set frame-ancestors 'none'.
        source: "/((?!share(?:/|$)|api/share/[^/]+/resources(?:/|$)).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        source: "/((?!share(?:/|$)|api/share(?:/|$)).*)",
        headers: [
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // These pages and APIs already send nosniff and the stricter no-referrer.
        source: "/((?!share(?:/|$)|api/share(?:/|$)|auth/confirm/?$|homepage-demo/review/?$|api/homepage-demo(?:/|$)).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "logo.clearbit.com",
      },
    ],
  },

  // 2026-08-26 -- Google Search Console reported a 404 for the legacy
  // static-site path /index.html (not referenced anywhere in this
  // codebase -- no internal link, sitemap entry, or canonical points to
  // it; a stale artifact from before this app existed, still crawled from
  // Google's historical index). This is the FIRST and only redirect
  // defined in this project -- no middleware.ts, no vercel.json redirect
  // rules, and no other redirects() entries exist, so this does not
  // create a second, competing redirect mechanism. Host/protocol
  // normalization (non-www -> www, HTTP -> HTTPS) is handled entirely by
  // Vercel's own domain configuration, outside this repository -- this
  // redirects() block only ever needs to resolve PATHS on whatever host
  // Vercel has already normalized the request to, so a relative
  // destination ("/") is correct and cannot itself introduce a redirect
  // chain or bypass that host-level normalization.
  async redirects() {
    return [
      {
        source: "/index.html",
        destination: "/",
        permanent: true,
      },
    ];
  },
};

export default function configureNext(phase: string): NextConfig {
  const env = process.env;
  if (
    phase !== PHASE_DEVELOPMENT_SERVER ||
    env.NODE_ENV !== "development" ||
    env.VERCEL === "1" ||
    env.VERCEL_ENV === "production" ||
    env.VERCEL_ENV === "preview" ||
    env.CI === "true" ||
    env.CI === "1"
  ) {
    return nextConfig;
  }

  const problems: string[] = [];
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  if (
    supabaseUrl &&
    URL.canParse(supabaseUrl) &&
    new URL(supabaseUrl).hostname.replace(/\.$/, "") === PRODUCTION_SUPABASE_HOST
  ) {
    problems.push("NEXT_PUBLIC_SUPABASE_URL points to production. Use the staging Supabase project.");
  }
  if (env.CREEM_API_BASE_URL?.trim().replace(/\/$/, "") !== CREEM_TEST_API_BASE_URL) {
    problems.push(`Set CREEM_API_BASE_URL to ${CREEM_TEST_API_BASE_URL}.`);
  }
  if (problems.length === 0) {
    return nextConfig;
  }

  const details = problems.join(" ");
  if (env.ALLOW_PRODUCTION_IN_DEV === "1") {
    console.warn(`[DEV SAFETY WARNING] ALLOW_PRODUCTION_IN_DEV=1 bypassed the local startup guard. ${details}`);
    return nextConfig;
  }

  throw new Error(`[DEV SAFETY] Local development startup blocked. ${details}`);
}
