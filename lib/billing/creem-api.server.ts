import "server-only";

export function creemMode(value: unknown) {
  if (value === "test") return "test";
  if (value === "prod" || value === "live" || value === "production") return "prod";
  return null;
}

function creemOrigin() {
  const base = new URL(process.env.CREEM_API_BASE_URL?.trim() || "https://api.creem.io");
  if (base.protocol !== "https:" || base.port || base.username || base.password ||
      base.search || base.hash || !["/", "/v1", "/v1/"].includes(base.pathname) ||
      !["api.creem.io", "test-api.creem.io"].includes(base.hostname)) {
    throw new Error("Invalid billing provider configuration");
  }
  return base.origin;
}

export function deploymentCreemMode() {
  return creemOrigin() === "https://test-api.creem.io" ? "test" : "prod";
}

export async function requestCreem(path: string, body?: object): Promise<unknown> {
  const apiKey = process.env.CREEM_API_KEY?.trim();
  if (!apiKey) throw new Error("Billing provider is not configured");
  const response = await fetch(new URL("/v1/" + path, creemOrigin()), {
    method: body ? "POST" : "GET",
    headers: { "x-api-key": apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("Billing provider request failed");
  return response.json();
}

export function isCreemUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      (url.hostname === "creem.io" || url.hostname.endsWith(".creem.io"));
  } catch {
    return false;
  }
}
