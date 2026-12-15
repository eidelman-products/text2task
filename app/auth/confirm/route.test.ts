import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/*
  Phase 0A -- first test coverage for this route. Focus: the
  homepage-demo claim intent continuity contract (email-confirmation
  signup path), plus baseline existing-behavior preservation.
*/

const exchangeCodeForSessionMock = vi.fn();
const getUserMock = vi.fn();
const ensureUserMock = vi.fn();
const scheduleSignupAttributionMock = vi.fn();

const user = {
  id: "user-1", email: "regular-user@example.com",
  confirmation_sent_at: new Date(Date.now() - 10000).toISOString(),
  email_confirmed_at: new Date().toISOString(),
};
const data = {
  user, session: { user, access_token: "access", refresh_token: "refresh" },
};
const currentUserMock = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: (writes: object[]) => void } }) => {
    let exchanged = false;
    return {
      auth: {
        exchangeCodeForSession: async (code: string) => {
          exchanged = true;
          options.cookies.setAll([{ name: "session", value: "new", options: {} }]);
          return exchangeCodeForSessionMock(code);
        },
        getUser: () => exchanged ? getUserMock() : currentUserMock(),
      },
    };
  },
}));

vi.mock("@/lib/supabase/ensureUser", () => ({
  ensureUser: (...args: unknown[]) => ensureUserMock(...args),
}));

vi.mock("@/lib/analytics/signup-attribution.server", () => ({
  scheduleSignupAttribution: (...args: unknown[]) =>
    scheduleSignupAttributionMock(...args),
}));

const { GET } = await import("./route");

const NORMAL_EMAIL = "regular-user@example.com";

function buildConfirmRequest(query: string) {
  return new NextRequest(`http://localhost/auth/confirm${query}`);
}

beforeEach(() => {
  currentUserMock.mockReset().mockResolvedValue({ data: { user: null }, error: null });
  exchangeCodeForSessionMock.mockReset().mockResolvedValue({ data, error: null });
  getUserMock.mockReset().mockResolvedValue({
    data: { user },
    error: null,
  });
  ensureUserMock
    .mockReset()
    .mockResolvedValue({ id: "user-1", email: NORMAL_EMAIL, plan: "free" });
  scheduleSignupAttributionMock.mockReset();
});

describe("GET /auth/confirm - homepage-demo claim intent continuity (Phase 0A)", () => {
  it("a successful confirmation WITH intent=homepage-demo-claim redirects to the claim continuation route", async () => {
    const response = await GET(
      buildConfirmRequest("?code=valid-code&intent=homepage-demo-claim")
    );

    expect(response.headers.get("location")).toContain(
      "/homepage-demo/claim/continue"
    );
    expect(response.headers.get("location")).not.toContain("/dashboard");
  });

  it("a successful confirmation WITHOUT intent redirects to the normal next destination", async () => {
    const response = await GET(buildConfirmRequest("?code=valid-code"));

    expect(response.headers.get("location")).toContain("/dashboard");
  });

  it("a missing code WITH intent preserves the intent on the /check-email retry redirect", async () => {
    const response = await GET(
      buildConfirmRequest("?intent=homepage-demo-claim")
    );

    expect(response.headers.get("location")).toContain("/check-email");
    expect(response.headers.get("location")).toContain("error=invalid_link");
    expect(response.headers.get("location")).toContain(
      "intent=homepage-demo-claim"
    );
  });

  it("a failed code exchange WITH intent preserves the intent on the /check-email retry redirect", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({
      error: { status: 400, code: "bad_code_verifier" },
    });

    const response = await GET(
      buildConfirmRequest("?code=bad-code&intent=homepage-demo-claim")
    );

    expect(response.headers.get("location")).toContain("/check-email");
    expect(response.headers.get("location")).toContain(
      "error=confirmation_failed"
    );
    expect(response.headers.get("location")).toContain(
      "intent=homepage-demo-claim"
    );
  });

  it("still fires signup_attribution for the email_confirmation auth flow when intent is present", async () => {
    await GET(buildConfirmRequest("?code=valid-code&intent=homepage-demo-claim"));

    expect(scheduleSignupAttributionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        authFlow: "email_confirmation",
      })
    );
  });
});

afterEach(() => { vi.unstubAllEnvs(); });

describe("legacy compatibility", () => {
  it("does not replace a signed-in account or consume a legacy code", async () => {
    currentUserMock.mockResolvedValue({ data: { user: { email: "other@example.test" } } });
    const response = await GET(buildConfirmRequest("?code=valid-code"));
      expect(await response.text()).toContain('You\'re signed in as <bdi class="account">other@example.test</bdi>');
    expect(exchangeCodeForSessionMock).not.toHaveBeenCalled();
  });

  it("distinguishes a true rejection from a missing verifier", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({ error: { status: 403, code: "otp_expired" } });
    expect((await GET(buildConfirmRequest("?code=used"))).headers.get("location")).toContain("link_rejected");
  });

  it("requires the recovery verifier suffix even with a reset destination", async () => {
    vi.stubEnv("AUTH_RECOVERY_SIGNING_KEY", "ab".repeat(32));
    const response = await GET(buildConfirmRequest("?code=valid-code&next=/reset-password"));
    expect(response.headers.get("location")).toContain("recovery_failed");
    expect(response.headers.has("set-cookie")).toBe(false);
  });

  it("accepts outstanding PKCE recovery links", async () => {
    vi.stubEnv("AUTH_RECOVERY_SIGNING_KEY", "ab".repeat(32));
    exchangeCodeForSessionMock.mockResolvedValue({ data: { ...data, redirectType: "PASSWORD_RECOVERY" }, error: null });
    const response = await GET(buildConfirmRequest("?code=valid-code&next=/reset-password"));
    expect(response.headers.get("location")).toContain("/reset-password");
    expect(response.headers.get("set-cookie")).toContain("t2t-recovery");
    expect(scheduleSignupAttributionMock).not.toHaveBeenCalled();
  });
});

describe("GET /auth/confirm - existing behavior preserved", () => {
  it("redirects to /login?error=invalid_confirmation_link for a missing code on the password-reset path", async () => {
    const response = await GET(
      buildConfirmRequest("?next=%2Freset-password")
    );

    expect(response.headers.get("location")).toContain(
      "error=invalid_confirmation_link"
    );
  });

  it("redirects to /login with confirmation_failed when ensureUser throws", async () => {
    ensureUserMock.mockRejectedValueOnce(new Error("db error"));

    const response = await GET(buildConfirmRequest("?code=valid-code"));

    expect(response.headers.get("location")).toContain("/login");
    expect(response.headers.get("location")).toContain(
      "error=confirmation_failed"
    );
  });

  it("redirects to /login with confirmation_failed when getUser fails after a successful exchange", async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null }, error: { message: "no user" } });

    const response = await GET(buildConfirmRequest("?code=valid-code"));

    expect(response.headers.get("location")).toContain("/login");
    expect(response.headers.get("location")).toContain(
      "error=confirmation_failed"
    );
  });
});
