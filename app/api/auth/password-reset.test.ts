import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as forgotPassword } from "./forgot-password/route";
import { POST as updatePassword } from "./update-password/route";

const { createClient, auth } = vi.hoisted(() => ({
  createClient: vi.fn(),
  auth: {
    getUser: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    signOut: vi.fn(),
    updateUser: vi.fn(),
  },
}));

vi.mock("@/lib/supabase/server", () => ({ createClient }));

const appOrigin = "https://www.text2task.com";
const testEmail = "customer@example.test";
const validPassword = "test-password";

function post(path: string, form: Record<string, string>, origin?: string, requestOrigin = appOrigin) {
  return new NextRequest(requestOrigin + path, {
    method: "POST",
    headers: origin === undefined ? undefined : { origin },
    body: new URLSearchParams(form),
  });
}

function expectRedirect(response: Response, path: string) {
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(appOrigin + path);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("VERCEL_URL", undefined);
  vi.stubEnv("VERCEL_BRANCH_URL", undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  createClient.mockResolvedValue({ auth });
  auth.getUser.mockResolvedValue({ data: { user: { id: "user-id" } }, error: null });
  auth.resetPasswordForEmail.mockResolvedValue({ error: null });
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("forgot password POST", () => {
  it("redirects without the email and uses the fixed recovery callback", async () => {
    const response = await forgotPassword(post("/api/auth/forgot-password", {
      email: " Customer@Example.test ",
    }));
    expectRedirect(response, "/forgot-password?sent=1");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(testEmail, {
      redirectTo: appOrigin + "/auth/confirm?next=/reset-password",
    });
  });

  it("redirects invalid emails to the form without calling Auth", async () => {
    const response = await forgotPassword(post("/api/auth/forgot-password", {
      email: "invalid-address",
    }));
    expectRedirect(response, "/forgot-password?error=invalid_email");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("uses the same notice when Auth reports a delivery error", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: new Error("delivery failed") });
    const response = await forgotPassword(post("/api/auth/forgot-password", { email: testEmail }));
    expectRedirect(response, "/forgot-password?sent=1");
  });
});

describe("update password POST", () => {
  function submit(password = validPassword, confirmPassword = password) {
    return updatePassword(post("/api/auth/update-password", { password, confirmPassword }, appOrigin));
  }

  it("redirects to login after updating the password and signing out", async () => {
    expectRedirect(await submit(), "/login?reset=1");
    expect(auth.updateUser).toHaveBeenCalledWith({ password: validPassword });
    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  it.each([
    ["short", "short", "password_too_short"],
    [validPassword, "another-password", "passwords_do_not_match"],
  ])("redirects form validation failures for %s and %s", async (password, confirmPassword, error) => {
    expectRedirect(await submit(password, confirmPassword), `/reset-password?error=${error}`);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("redirects if the recovery session has expired", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error("expired") });
    expectRedirect(await submit(), "/reset-password?error=missing_session");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("redirects if Auth could not update the password", async () => {
    auth.updateUser.mockResolvedValue({ error: new Error("update failed") });
    expectRedirect(await submit(), "/reset-password?error=update_failed");
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it.each([undefined, "null", "https://other.example.test", "http://www.text2task.com"])(
    "returns 403 without reading the session for Origin %s",
    async (origin) => {
      const response = await updatePassword(post("/api/auth/update-password", {}, origin));
      expect(response.status).toBe(403);
      expect(response.headers.has("location")).toBe(false);
      expect(createClient).not.toHaveBeenCalled();
    }
  );
});

describe("Preview password reset", () => {
  const deployment = "https://deployment.vercel.app";
  const alias = "https://branch-alias.vercel.app";
  const lookalike = "https://branch-alias-lookalike.vercel.app";

  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "deployment.vercel.app");
    vi.stubEnv("VERCEL_BRANCH_URL", "branch-alias.vercel.app");
  });

  it.each([deployment, alias])("keeps reset and password updates on %s", async (origin) => {
    const forgot = await forgotPassword(post("/api/auth/forgot-password", { email: testEmail }, origin, origin));
    expect(forgot.status).toBe(303);
    expect(forgot.headers.get("location")).toBe(origin + "/forgot-password?sent=1");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(testEmail, {
      redirectTo: origin + "/auth/confirm?next=/reset-password",
    });

    const updated = await updatePassword(post("/api/auth/update-password", {
      password: validPassword, confirmPassword: validPassword,
    }, origin, origin));
    expect(updated.status).toBe(303);
    expect(updated.headers.get("location")).toBe(origin + "/login?reset=1");
  });

  it("uses the deployment fallback for an unrecognized request host and rejects its Origin", async () => {
    const forgot = await forgotPassword(post("/api/auth/forgot-password", { email: testEmail }, alias, lookalike));
    expect(forgot.headers.get("location")).toBe(deployment + "/forgot-password?sent=1");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(testEmail, {
      redirectTo: deployment + "/auth/confirm?next=/reset-password",
    });
    expect((await updatePassword(post("/api/auth/update-password", {}, lookalike, lookalike))).status).toBe(403);
  });
});
