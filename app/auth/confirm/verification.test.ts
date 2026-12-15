import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, HEAD, POST } from "./route";
import { POST as updatePassword } from "@/app/api/auth/update-password/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { hasLocalDemoClaim } from "@/lib/homepage-demo/local-claim.server";
import { recoveryChallenge } from "@/lib/auth/recovery.server";
import { createClient } from "@/lib/supabase/server";
import { proxy } from "@/proxy";

const { ensureUser, attribution } = vi.hoisted(() => ({
  ensureUser: vi.fn(), attribution: vi.fn(),
}));
vi.mock("@/lib/supabase/ensureUser", () => ({ ensureUser }));
vi.mock("@/lib/analytics/signup-attribution.server", () => ({ scheduleSignupAttribution: attribution }));
vi.mock("@/lib/analytics/internal-events.server", () => ({ logAnalyticsEventSafe: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar.cookies }));

const origin = "https://www.text2task.com";
const url = origin + "/auth/confirm";
const hash = "pkce_opaque-token";
const user = {
  id: "user-1", email: "owner@example.test",
  confirmation_sent_at: new Date(Date.now() - 6000).toISOString(),
  email_confirmed_at: new Date().toISOString(),
};
const session = {
  access_token: "access", refresh_token: "refresh", user, expires_in: 3600, token_type: "bearer",
};
const verify = vi.fn();
const identity = vi.fn();
let jar: NextResponse;
let ip = 1;
let password = "old-password";
let logoutStatus = 204;
const service = vi.fn(async (input: string, init: RequestInit) => {
  const target = new URL(input);
  if (target.origin !== "https://fixture.supabase.co") throw new Error("unexpected host");
  const body = JSON.parse(String(init.body ?? "{}"));
  const auth = new Headers(init.headers).get("authorization");
  switch (target.pathname) {
    case "/auth/v1/verify": return verify(body);
    case "/auth/v1/user":
      if (auth !== "Bearer access") return Response.json({}, { status: 401 });
      if (init.method === "PUT") password = body.password;
      return identity();
    case "/auth/v1/logout": return new Response(null, { status: logoutStatus });
    case "/auth/v1/recover": return Response.json({});
    case "/auth/v1/token":
      if (body.auth_code === "old-code" && body.code_verifier) return Response.json(session);
      if (body.password === password && body.email === user.email) return Response.json(session);
  }
  return Response.json({ msg: "invalid" }, { status: 400 });
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture-anon");
  vi.stubEnv("AUTH_RECOVERY_SIGNING_KEY", "ab".repeat(32));
  vi.stubGlobal("fetch", service);
  jar = new NextResponse();
  ip++;
  password = "old-password";
  logoutStatus = 204;
  verify.mockImplementation(() => Response.json(session));
  identity.mockImplementation(() => Response.json(user));
  ensureUser.mockResolvedValue(user);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function prepare(fields = "type=email&token_hash=" + hash) {
  const page = GET(new NextRequest(url + "?v=2"));
  return page.then(response => {
    const cookie = response.cookies.getAll()[0];
    return (extraHeaders: Record<string, string> = {}, suffix = "") => {
      const request = new NextRequest(url + suffix, {
        method: "POST",
        headers: {
          origin, "content-type": "application/x-www-form-urlencoded",
          "x-text2task-dev-client-ip": "8.8.8." + ip, ...extraHeaders,
        },
        body: fields + "&csrf=" + cookie.value,
      });
      request.cookies.set(cookie.name, cookie.value);
      for (const item of jar.cookies.getAll()) request.cookies.set(item.name, item.value);
      return request;
    };
  });
}

it("serves repeated GET, HEAD and prefetch with no Auth, layout, tracking or token exchange", async () => {
  await proxy(new NextRequest(origin + "/text2task-logo.png", { headers: { cookie: "sb-fixture-auth-token=invalid" } }));
  for (const query of ["?v=2", "?v=2", "?v=2&code=x", "?v=2&token_hash=x", "?code=x"]) {
    const request = new NextRequest(url + query, { headers: { purpose: "prefetch" } });
    await proxy(request);
    const response = await GET(request);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    if (query === "?v=2") {
      const html = await response.text();
      const nonce = html.match(/<script nonce="([^"]+)"/)?.[1];
      const csp = response.headers.get("content-security-policy");
      expect(csp).toContain("script-src 'nonce-" + nonce + "'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("form-action 'self'");
      expect(csp).toContain("img-src 'self'");
      expect(html).not.toMatch(/<script src|analytics|supabase|_next/i);
    }
  }
  expect(HEAD().status).toBe(204);
  expect(service).not.toHaveBeenCalled();
  expect(ensureUser).not.toHaveBeenCalled();
});

it("verifies once and commits SSR cookies on a clean 303, even on double submit", async () => {
  const logs = vi.spyOn(console, "error");
  const make = await prepare();
  const [ok, replay] = await Promise.all([POST(make()), POST(make())]);
  expect(ok.status).toBe(303);
  expect(ok.headers.get("location")).toBe(origin + "/dashboard");
  expect(ok.cookies.get("sb-fixture-auth-token")?.value).toBeTruthy();
  expect(replay.status).toBe(403);
  expect(verify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "email", token_hash: hash }));
  expect(identity).toHaveBeenCalledOnce();
  expect(attribution).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ authFlow: "email_confirmation" }));
  expect(attribution.mock.calls[0][0].request.body).toBeNull();
  expect(JSON.stringify([logs.mock.calls, attribution.mock.calls, [...ok.headers]])).not.toContain(hash);
  const follow = await proxy(new NextRequest(origin + "/dashboard", { headers: { "x-t2t-confirm": "1" } }));
  expect(follow.status).toBe(204);
});

it("blocks a different signed-in account before consuming the link, including a session opened after landing", async () => {
  const make = await prepare();
  const previous = await POST((await prepare())());
  for (const item of previous.cookies.getAll()) if (item.value) jar.cookies.set(item.name, item.value);
  identity.mockImplementation(() => Response.json({ id: "other", email: "other@example.test" }));
  const blocked = await POST(make());
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toEqual({
    account: "other@example.test", csrf: blocked.cookies.get("t2t-confirm")?.value, signOut: expect.any(String),
  });
  expect(blocked.cookies.has("sb-fixture-auth-token")).toBe(false);
  expect(verify).toHaveBeenCalledOnce();
});

it.each(["ok", "switch", "failed"])("requires explicit, account-bound local sign-out (%s)", async scenario => {
  const previous = await POST((await prepare())());
  for (const item of previous.cookies.getAll()) if (item.value) jar.cookies.set(item.name, item.value);
  const blocked = await POST((await prepare("type=recovery&token_hash=" + hash))());
  const { csrf, signOut } = await blocked.json();
  expect(blocked.status).toBe(409);
  expect(blocked.cookies.get("t2t-confirm")?.value).toBe(csrf);
  function submit(extra = "", source = origin) {
    const request = new NextRequest(url, {
      method: "POST", headers: { origin: source, "x-text2task-dev-client-ip": "8.8.8." + ip },
      body: new URLSearchParams("csrf=" + csrf + "&sign_out=" + signOut + extra),
    });
    request.cookies.set("t2t-confirm", csrf);
    for (const cookie of jar.cookies.getAll()) request.cookies.set(cookie.name, cookie.value);
    return POST(request);
  }
  expect((await submit("&type=recovery&token_hash=" + hash)).status).toBe(400);
  expect((await submit("", "https://other.test")).status).toBe(403);
  if (scenario === "switch") identity.mockImplementation(() => Response.json({ id: "other", email: "other@example.test" }));
  if (scenario === "failed") logoutStatus = 400;
  const response = await submit();
  expect((await submit()).status).toBe(403);
  expect(verify).toHaveBeenCalledOnce();
  const calls = service.mock.calls.filter(([input]) => input.includes("/logout"));
  if (scenario === "switch") {
    expect(calls).toHaveLength(0);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ account: "other@example.test" });
  } else {
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toContain("scope=local");
    if (scenario === "failed") {
      expect(response.status).toBe(503);
      expect(response.cookies.getAll()).toHaveLength(0);
    } else {
      expect(response.status).toBe(200);
      expect(response.cookies.get("sb-fixture-auth-token")?.expires).toEqual(new Date(0));
      const next = await response.json();
      expect(next.csrf).not.toBe(csrf);
      expect(next.csrf).toBe(response.cookies.get("t2t-confirm")?.value);
    }
  }
});

it.each([
  "type=email", "type=email&token_hash=", "token_hash=x", "type=email&token_hash=%20",
  "type=email&token_hash=%ZZ", "type=email&token_hash=x&token_hash=y", "type=email&token_hash=x&type=recovery",
  "type=email&token_hash=x&code=abc", "type=signup&token_hash=x", "type=recovery&token_hash=x&redirect_to=demo",
  "type=email&token_hash=x&next=/reset-password", "type=email&token_hash=x&redirect_to=y&redirect_to=z",
  "type=email&token_hash=x&csrf=x", "type=email&token_hash=" + "a".repeat(513),
  "type=email&token_hash=x&redirect_to=" + "a".repeat(4100),
])("rejects malformed input before Auth (%#)", async fields => {
  expect((await POST((await prepare(fields))())).status).toBe(400);
  expect(service).not.toHaveBeenCalled();
});

it("requires a current challenge, exact origin, clean action and form encoding", async () => {
  const make = await prepare();
  const missing = make();
  missing.cookies.clear();
  for (const request of [missing, make({ origin: "null" }), make({ origin: "https://attacker.test" }),
    make({ "content-type": "application/json" }), make({}, "?code=abc")]) {
    expect((await POST(request)).status).toBeGreaterThanOrEqual(400);
  }
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 601000);
  expect((await POST(make())).status).toBe(403);
  expect(service).not.toHaveBeenCalled();
});

it.each([
  ["?next=/api/billing/continue", true, "/api/billing/continue"],
  ["?next=/api/billing/continue", false, "/dashboard"],
  ["?intent=homepage-demo-claim", false, "/homepage-demo/claim/continue"],
  ["?next=/reset-password", true, "/dashboard"],
  ["?next=//example.com", true, "/dashboard"],
  ["?next=/api/billing/continue&next=/dashboard", true, "/dashboard"],
  ["?intent=homepage-demo-claim#x", false, "/dashboard"],
  ["https://other.test/auth/confirm?intent=homepage-demo-claim", false, "/dashboard"],
  ["https://www.text2task.com:443/auth/confirm?intent=homepage-demo-claim", false, "/dashboard"],
])("maps only exact callback hints %s with local purchase intent %s", async (hint, pro, path) => {
  if (pro) jar.cookies.set("t2t_purchase_intent", "upgrade_pro");
  const fields = new URLSearchParams({ type: "email", token_hash: hash,
    redirect_to: hint.startsWith("?") ? url + hint : hint });
  const result = await POST((await prepare(fields.toString()))());
  expect(result.headers.get("location")).toBe(origin + path);
  expect(verify).toHaveBeenCalledOnce();
});

it.each(["used", "provider", "no session", "mismatch", "stale", "ensure", "getUser"])(
  "discards staged cookies after %s", async scenario => {
    if (scenario === "used" || scenario === "provider") {
      verify.mockResolvedValue(Response.json({ msg: hash }, { status: scenario === "used" ? 403 : 500 }));
    }
    if (scenario === "no session") verify.mockResolvedValue(Response.json({ user }));
    if (scenario === "stale") verify.mockResolvedValue(Response.json({ ...session, expires_at: 1 }));
    if (scenario === "mismatch") identity.mockResolvedValue(Response.json({ ...user, id: "other" }));
    if (scenario === "getUser") identity.mockResolvedValue(Response.json({}, { status: 403 }));
    if (scenario === "ensure") ensureUser.mockRejectedValue(new Error(hash));
    const response = await POST((await prepare())());
    expect(response.headers.get("location")).toBe(origin + (scenario === "used" ?
      "/check-email?error=link_rejected" : "/login?error=confirmation_failed"));
    expect(response.cookies.has("sb-fixture-auth-token")).toBe(false);
    expect(verify).toHaveBeenCalledOnce();
    expect(attribution).not.toHaveBeenCalled();
  }
);

it("does not attribute a recovery token relabelled as email or grant reset access", async () => {
  identity.mockResolvedValue(Response.json({ ...user, recovery_sent_at: new Date().toISOString() }));
  const response = await POST((await prepare())());
  expect(response.cookies.has("t2t-recovery")).toBe(false);
  expect(attribution).not.toHaveBeenCalled();
});

it("does not log provider transport exceptions that include the token", async () => {
  const logs = vi.spyOn(console, "error");
  verify.mockRejectedValue(new Error(hash));
  const response = await POST((await prepare())());
  expect(response.headers.get("location")).toContain("confirmation_failed");
  expect(logs).not.toHaveBeenCalled();
  expect(verify).toHaveBeenCalledOnce();
});

it("supports an actual SDK-issued reset verifier and diagnoses a missing verifier separately", async () => {
  const reset = url + "?code=old-code&next=/reset-password";
  const missing = await GET(new NextRequest(reset));
  expect(missing.headers.get("location")).toBe(origin + "/login?error=recovery_verifier");
  const client = await createClient();
  await client.auth.resetPasswordForEmail(user.email, { redirectTo: url + "?next=/reset-password" });
  const request = new NextRequest(reset);
  for (const item of jar.cookies.getAll()) request.cookies.set(item.name, item.value);
  const response = await GET(request);
  expect(response.headers.get("location")).toBe(origin + "/reset-password");
  expect(response.cookies.get("t2t-recovery")?.value).toBeTruthy();
  expect(attribution).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
});

it("never retries a signup hash relabelled as recovery using a different type", async () => {
  verify.mockResolvedValue(Response.json({ msg: "rejected" }, { status: 403 }));
  const response = await POST((await prepare("type=recovery&token_hash=" + hash))());
  expect(response.headers.get("location")).toBe(origin + "/login?error=recovery_rejected");
  expect(response.cookies.has("t2t-recovery")).toBe(false);
  expect(verify).toHaveBeenCalledOnce();
  expect(attribution).not.toHaveBeenCalled();
});

it("leaves the link unused if the recovery key is unavailable", async () => {
  vi.stubEnv("AUTH_RECOVERY_SIGNING_KEY", "invalid");
  const response = await POST((await prepare("type=recovery&token_hash=" + hash))());
  expect(response.headers.get("location")).toBe(origin + "/login?error=recovery_failed");
  expect(verify).not.toHaveBeenCalled();
});

it("limits verification bursts even with fresh challenges", async () => {
  verify.mockImplementation(() => Response.json({}, { status: 403 }));
  for (let i = 0; i < 12; i++) await POST((await prepare())());
  expect((await POST((await prepare())())).status).toBe(429);
  expect(verify).toHaveBeenCalledTimes(12);
});

it.each(["/login", "/check-email"])("scrubs email addresses from old %s URLs", async path => {
  const response = await proxy(new NextRequest(origin + path + "?email=test%2Bdemo%40example.test&intent=homepage-demo-claim"));
  expect(response.headers.get("location")).toBe(origin + path + "?intent=homepage-demo-claim");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
});

it.each(["both", "continuation", "claim"])("preserves the original demo through cross-browser confirmation, forgot password, reset and login (%s)", async mode => {
  const intent = "homepage-demo-claim";
  const review = origin + "/homepage-demo/claim/continue";
  const otherBrowser = await POST((await prepare(new URLSearchParams({
    token_hash: hash, type: "email", redirect_to: url + "?intent=" + intent,
  }).toString()))());
  expect(otherBrowser.headers.get("location")).toBe(review);
  expect(await hasLocalDemoClaim()).toBe(false);

  const claim = "t2t_homepage_demo_claim_dev";
  const continuation = "t2t_homepage_demo_claim_continuation_dev";
  if (mode !== "continuation") jar.cookies.set(claim, "a".repeat(43));
  if (mode !== "claim") jar.cookies.set(continuation, "b".repeat(43));
  function form(path: string, fields: Record<string, string>) {
    const request = new NextRequest(origin + path, {
      method: "POST", headers: { origin }, body: new URLSearchParams(fields),
    });
    for (const item of jar.cookies.getAll()) request.cookies.set(item.name, item.value);
    return request;
  }
  function apply(response: NextResponse) {
    expect(response.cookies.has(claim)).toBe(false);
    expect(response.cookies.has(continuation)).toBe(false);
    for (const item of response.cookies.getAll()) {
      if (item.value) jar.cookies.set(item.name, item.value);
      else jar.cookies.delete(item.name);
    }
  }
  const forgot = await forgotPassword(form("/api/auth/forgot-password", { email: user.email, intent }));
  expect(forgot.headers.get("location")).toBe(origin + "/forgot-password?intent=" + intent + "&sent=1");
  apply(forgot);
  const reset = await POST((await prepare("type=recovery&token_hash=pkce_reset"))());
  expect(reset.headers.get("location")).toBe(origin + "/reset-password");
  apply(reset);
  const recovery = await recoveryChallenge((await createClient()).auth, jar.cookies);
  expect(recovery).toBeTruthy();
  const updated = await updatePassword(form("/api/auth/update-password", {
    password: "new-password", confirmPassword: "new-password", recovery: recovery ?? "",
  }));
  apply(updated);
  expect(updated.headers.get("location")).toBe(origin + "/login?reset=1&intent=" + intent);
  expect(jar.cookies.get("sb-fixture-auth-token")?.value).toBeFalsy();
  const loggedIn = await login(form("/api/auth/login", { email: user.email, password: "new-password", intent }));
  expect(loggedIn.headers.get("location")).toBe(review);
  expect(await hasLocalDemoClaim()).toBe(true);
  const revisit = new NextRequest(origin + "/login");
  for (const item of jar.cookies.getAll()) revisit.cookies.set(item.name, item.value);
  expect((await proxy(revisit)).headers.get("location")).toBe(review);
  expect(service.mock.calls.some(([input]) => input.includes("claim/save"))).toBe(false);
});

it.each([204, 400])("updates the intended account, clears cookies and allows login after logout status %i", async status => {
  logoutStatus = status;
  if (status === 400) {
    const largeUser = { ...user, user_metadata: { fixture: "a".repeat(4200) } };
    verify.mockImplementation(() => Response.json({ ...session, user: largeUser }));
  }
  const response = await POST((await prepare("type=recovery&token_hash=" + hash))());
  expect(response.headers.get("location")).toBe(origin + "/reset-password");
  expect(verify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "recovery", token_hash: hash }));
  expect(attribution).not.toHaveBeenCalled();
  for (const item of response.cookies.getAll()) jar.cookies.set(item.name, item.value);
  const challenge = await recoveryChallenge((await createClient()).auth, jar.cookies);
  expect(challenge).toBeTruthy();
  const request = new NextRequest(origin + "/api/auth/update-password", {
    method: "POST", headers: { origin },
    body: new URLSearchParams({ password: "new-password", confirmPassword: "new-password", recovery: challenge ?? "" }),
  });
  for (const item of jar.cookies.getAll()) request.cookies.set(item.name, item.value);
  const updated = await updatePassword(request);
  expect(updated.headers.get("location")).toBe(origin + "/login?reset=1");
  expect(password).toBe("new-password");
  const names = jar.cookies.getAll().map(item => item.name).filter(name => name.startsWith("sb-fixture-auth-token"));
  expect(names.length).toBeGreaterThanOrEqual(status === 400 ? 2 : 1);
  for (const name of [...names, "t2t-recovery"]) {
    expect(updated.cookies.get(name)).toMatchObject({ value: "", expires: new Date(0) });
    jar.cookies.delete(name);
  }
  expect(jar.cookies.get("sb-fixture-auth-token")?.value).toBeFalsy();
  const follow = new NextRequest(origin + "/login?reset=1");
  for (const item of jar.cookies.getAll()) follow.cookies.set(item.name, item.value);
  expect((await proxy(follow)).headers.get("location")).toBeNull();
  const loggedIn = await login(new NextRequest(origin + "/api/auth/login", {
    method: "POST", body: new URLSearchParams({ email: user.email, password: "new-password" }),
  }));
  expect(loggedIn.headers.get("location")).toBe(origin + "/dashboard");
  expect(jar.cookies.get("sb-fixture-auth-token")?.value).toBeTruthy();
});
