import "server-only";

import { SITE_ORIGIN } from "@/app/lib/site-config";

const PRODUCTION_APEX_ORIGIN = "https://text2task.com";

function parseOrigin(value: string | undefined): URL | null {
  if (!value) return null;

  try {
    const url = new URL(value);
    return value === url.origin || value === `${url.origin}/` ? url : null;
  } catch {
    return null;
  }
}

function getPreviewOrigin(host: string | undefined): string | null {
  if (!host) return null;
  const origin = "https://" + host;
  const url = parseOrigin(origin);
  return url?.origin === origin && !url.port ? origin : null;
}

function getPreviewOrigins() {
  return [getPreviewOrigin(process.env.VERCEL_URL), getPreviewOrigin(process.env.VERCEL_BRANCH_URL)];
}

export function getCanonicalAppOrigin(requestOrigin?: string): string {
  const configuredSiteUrls = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
  ];

  if (process.env.VERCEL_ENV === "preview") {
    const previewOrigins = getPreviewOrigins();
    if (requestOrigin && previewOrigins.includes(requestOrigin)) return requestOrigin;
    const [deploymentOrigin] = previewOrigins;
    if (deploymentOrigin) return deploymentOrigin;

    for (const value of configuredSiteUrls) {
      const url = parseOrigin(value);
      if (url?.protocol === "https:") return url.origin;
    }

    return SITE_ORIGIN;
  }

  if (process.env.NODE_ENV === "development") {
    const port = process.env.PORT;
    if (port !== undefined) {
      return /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535
        ? new URL(`http://localhost:${port}`).origin
        : SITE_ORIGIN;
    }

    for (const value of configuredSiteUrls) {
      const url = parseOrigin(value);
      if (url?.protocol === "http:" && url.hostname === "localhost" && url.port) {
        return url.origin;
      }
    }

    return "http://localhost:3000";
  }

  return SITE_ORIGIN;
}

// Email links must never fall back from Preview to a production site setting.
export function getAuthOrigin(requestOrigin: string): string | null {
  const origin = getCanonicalAppOrigin(requestOrigin);
  if (process.env.VERCEL_ENV === "preview" &&
      (!getPreviewOrigins().includes(origin) || origin === SITE_ORIGIN || origin === PRODUCTION_APEX_ORIGIN)) {
    return null;
  }
  return origin;
}

export function hasAllowedAppOrigin(origin: string | null): boolean {
  if (process.env.VERCEL_ENV === "preview") {
    return origin !== null && getPreviewOrigins().includes(origin);
  }

  const canonicalOrigin = getCanonicalAppOrigin();
  return (
    origin === canonicalOrigin ||
    (canonicalOrigin === SITE_ORIGIN && origin === PRODUCTION_APEX_ORIGIN)
  );
}
