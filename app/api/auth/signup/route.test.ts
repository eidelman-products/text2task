import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/*
  Phase 0A -- first test coverage for this route. Focus: the
  homepage-demo claim intent continuity contract (does signup preserve
  ?intent=homepage-demo-claim through to the right destination/email
  redirect), plus baseline existing-behavior preservation so a future
  change can't silently regress normal signup.
*/

const signUpMock = vi.fn();
const resend = vi.fn();
const ensureUserMock = vi.fn();
const scheduleEmailSignupAttributionCaptureMock = vi.fn();
const scheduleSignupAttributionMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve({ auth: { signUp: signUpMock, resend } }),
}));

vi.mock("@/lib/supabase/ensureUser", () => ({
  ensureUser: (...args: unknown[]) => ensureUserMock(...args),
}));

vi.mock("@/lib/analytics/signup-attribution.server", () => ({
  scheduleEmailSignupAttributionCapture: (...args: unknown[]) =>
    scheduleEmailSignupAttributionCaptureMock(...args),
  scheduleSignupAttribution: (...args: unknown[]) =>
    scheduleSignupAttributionMock(...args),
}));

const { POST } = await import("./route");

const { POST: resendConfirmation } = await import("../resend-confirmation/route");

const NORMAL_EMAIL = "regular-user@example.com";

function buildSignupRequest(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  resend.mockReset();
  signUpMock.mockReset();
  ensureUserMock.mockReset();
  scheduleEmailSignupAttributionCaptureMock.mockReset();
  scheduleSignupAttributionMock.mockReset();
  ensureUserMock.mockResolvedValue({
    id: "user-1",
    email: NORMAL_EMAIL,
    plan: "free",
  });
});

afterEach(() => { vi.unstubAllEnvs(); });

it("remembers the signup email only for the short-lived confirmation screen", async () => {
  vi.stubEnv("NODE_ENV", "production");
  signUpMock.mockResolvedValue({ data: { user: null, session: null }, error: null });
  const response = await POST(buildSignupRequest({ email: "Person+demo@example.test", password: "test-password" }));
  expect(response.cookies.get("t2t-confirmation-email")).toMatchObject({
    value: "person+demo@example.test", path: "/check-email", maxAge: 300, secure: true, httpOnly: true, sameSite: "lax",
  });
  expect(response.headers.get("location")).toBeNull();
});

it.each([
  ["", false, "next=/dashboard"],
  ["", true, "next=/api/billing/continue"],
  ["homepage-demo-claim", true, "intent=homepage-demo-claim"],
])("pins signup and resend to the trusted Preview origin for %s (Pro %s)", async (intent, pro, query) => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_URL", "deployment.vercel.app");
  vi.stubEnv("VERCEL_BRANCH_URL", "branch.vercel.app");
  signUpMock.mockResolvedValue({ data: { user: null, session: null }, error: null });
  for (const handler of [POST, resendConfirmation]) {
    const request = new NextRequest("https://branch.vercel.app/api/auth/signup", {
      method: "POST", headers: { "x-forwarded-host": "evil.example" },
      body: JSON.stringify({ email: NORMAL_EMAIL, password: "valid-password", intent }),
    });
    if (pro) request.cookies.set("t2t_purchase_intent", "upgrade_pro");
    expect((await handler(request)).status).toBe(200);
  }
  for (const call of [signUpMock, resend]) {
    expect(call).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      options: { emailRedirectTo: "https://branch.vercel.app/auth/confirm?" + query },
    }));
  }
});

it("never sends Preview users to Production on missing Preview configuration", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_URL", undefined);
  vi.stubEnv("VERCEL_BRANCH_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://www.text2task.com");
  for (const handler of [POST, resendConfirmation]) {
    expect((await handler(buildSignupRequest({ email: NORMAL_EMAIL, password: "valid-password" }))).status).toBe(503);
  }
  expect(signUpMock).not.toHaveBeenCalled();
  expect(resend).not.toHaveBeenCalled();
});

describe("POST /api/auth/signup - homepage-demo claim intent continuity (Phase 0A)", () => {
  it("an immediate-session signup WITH intent=homepage-demo-claim reports the claim continuation destination", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: {} },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({
        email: NORMAL_EMAIL,
        password: "correct-password",
        intent: "homepage-demo-claim",
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.needsEmailConfirmation).toBe(false);
    expect(body.destination).toBe("/homepage-demo/claim/continue");
  });

  it("an immediate-session signup WITHOUT intent reports the normal /dashboard destination", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: {} },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.destination).toBe("/dashboard");
  });

  it("an email-confirmation-required signup WITH intent builds an /auth/confirm redirect carrying the intent", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: null },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({
        email: NORMAL_EMAIL,
        password: "correct-password",
        intent: "homepage-demo-claim",
      })
    );
    await response.json();

    expect(signUpMock).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          emailRedirectTo: expect.stringContaining(
            "/auth/confirm?intent=homepage-demo-claim"
          ),
        }),
      })
    );
  });

  it("an email-confirmation-required signup WITHOUT intent builds a normal /auth/confirm?next=... redirect", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: null },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );
    await response.json();

    const emailRedirectTo = (signUpMock.mock.calls[0][0] as {
      options: { emailRedirectTo: string };
    }).options.emailRedirectTo;

    expect(emailRedirectTo).toContain("/auth/confirm");
    expect(emailRedirectTo).not.toContain("intent=homepage-demo-claim");
  });

  it("an invalid/unrecognized intent value is treated exactly like no intent at all", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: {} },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({
        email: NORMAL_EMAIL,
        password: "correct-password",
        intent: "not-a-real-intent",
      })
    );
    const body = await response.json();

    expect(body.destination).toBe("/dashboard");
  });
});

describe("POST /api/auth/signup - existing behavior preserved", () => {
  it("returns 400 for a missing password", async () => {
    const response = await POST(buildSignupRequest({ email: NORMAL_EMAIL }));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe("Missing email or password");
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("returns 400 for a password shorter than 6 characters", async () => {
    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "abc" })
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe("Password must be at least 6 characters");
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("returns a stable 400 error without auth provider details", async () => {
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "https://internal.example.test/signup?token=test-secret" },
    });

    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      code: "SIGNUP_FAILED",
      error: "Could not create your account. Check your details and try again.",
    });
  });

  it("returns 400 for malformed JSON, without throwing", async () => {
    const request = new NextRequest("http://localhost/api/auth/signup", {
      method: "POST",
      body: "{not valid json",
      headers: { "content-type": "application/json" },
    });

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe("Missing email or password");
  });

  it("calls ensureUser and fires signup_success only for the immediate-session case", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: {} },
      error: null,
    });

    await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );

    expect(ensureUserMock).toHaveBeenCalledWith({
      id: "user-1",
      email: NORMAL_EMAIL,
    });
    expect(scheduleSignupAttributionMock).toHaveBeenCalledTimes(1);
  });

  it("does not call ensureUser or fire signup_success when email confirmation is required", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: null },
      error: null,
    });

    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );
    const body = await response.json();

    expect(body.needsEmailConfirmation).toBe(true);
    expect(ensureUserMock).not.toHaveBeenCalled();
    expect(scheduleSignupAttributionMock).not.toHaveBeenCalled();
  });

  it("always fires signup_attribution_captured when a user id exists, regardless of confirmation status", async () => {
    signUpMock.mockResolvedValue({
      data: { user: { id: "user-1", email: NORMAL_EMAIL }, session: null },
      error: null,
    });

    await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );

    expect(scheduleEmailSignupAttributionCaptureMock).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", authFlow: "email_signup" })
    );
  });

  it("never throws even on an unexpected internal error", async () => {
    signUpMock.mockRejectedValue(new Error("unexpected"));

    const response = await POST(
      buildSignupRequest({ email: NORMAL_EMAIL, password: "correct-password" })
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.error).toBe("Unexpected error");
  });
});
