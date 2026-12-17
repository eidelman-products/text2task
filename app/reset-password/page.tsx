import { cookies } from "next/headers";
import { localDemoIntent } from "@/lib/homepage-demo/local-claim.server";
import { HOMEPAGE_DEMO_CLAIM_LOGIN_PATH } from "@/lib/auth/homepage-demo-auth-intent";
import { recoveryChallenge } from "@/lib/auth/recovery.server";
import { AuthCard, AuthFrame, AuthNotice, SupportLine } from "../components/auth/auth-shell";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
};

type SearchParams = {
  error?: string;
};

type PageProps = {
  searchParams?: Promise<SearchParams>;
};

function getErrorMessage(error?: string) {
  switch (error) {
    case "missing_session":
      return "This reset link is invalid or has expired. Please request a new one.";
    case "password_too_short":
      return "Password must be at least 8 characters long.";
    case "passwords_do_not_match":
      return "The passwords do not match.";
    case "update_failed":
      return "We could not update your password. Please try again.";
    default:
      return "";
  }
}

export default async function ResetPasswordPage({ searchParams }: PageProps) {
  const params = (await searchParams) ?? {};
  const errorMessage = getErrorMessage(params.error);

  const supabase = await createClient();
  const jar = await cookies();
  const hasRecoverySession = await recoveryChallenge(supabase.auth, jar);
  const intent = localDemoIntent(jar);
  const visibleErrorMessage = hasRecoverySession ? errorMessage : "";

  return (
    <AuthFrame
      footer={
        <>
          <Link href="/" className="tt-auth-muted-link">
            Back to home
          </Link>
          <SupportLine />
        </>
      }
    >
      <AuthCard
        title="Set a new password"
        lead="Choose a strong password for your Text2Task account."
      >
        {visibleErrorMessage ? (
          <AuthNotice tone="error">{visibleErrorMessage}</AuthNotice>
        ) : null}

        {!hasRecoverySession ? (
          <>
            <AuthNotice tone="warning">
              Your recovery session is missing or expired. Please request a
              new password reset email.
            </AuthNotice>

            <Link
              href={intent ? `/forgot-password?intent=${intent}` : "/forgot-password"}
              className="tt-button tt-focus"
              data-variant="primary"
              data-size="lg"
            >
              Request new reset link
            </Link>
          </>
        ) : (
          <>
            <form
              id="reset-password-form"
              action="/api/auth/update-password"
              method="post"
              className="tt-auth-form"
            >
              <input type="hidden" name="recovery" value={hasRecoverySession} />
              <div className="tt-field">
                <label htmlFor="password">New password</label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  className="tt-control tt-focus"
                />
              </div>

              <div className="tt-field">
                <label htmlFor="confirmPassword">Confirm new password</label>
                <input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Repeat the new password"
                  className="tt-control tt-focus"
                />
              </div>

              <button
                id="reset-password-submit"
                type="submit"
                className="tt-button tt-focus"
                data-variant="primary"
                data-size="lg"
              >
                Update password
              </button>
            </form>

            <script
              dangerouslySetInnerHTML={{
                __html: `
                  (() => {
                    const form = document.getElementById("reset-password-form");
                    const submitButton = document.getElementById("reset-password-submit");

                    if (!form || !submitButton) return;

                    form.addEventListener("submit", (event) => {
                      if (!form.checkValidity()) return;

                      if (form.dataset.submitting === "true") {
                        event.preventDefault();
                        return;
                      }

                      form.dataset.submitting = "true";
                      submitButton.disabled = true;
                      submitButton.textContent = "Updating...";
                    });
                  })();
                `,
              }}
            />

            <p className="tt-auth-small">
              After you update your password, we’ll take you back to log in.
            </p>
          </>
        )}

        <Link
          href={intent ? HOMEPAGE_DEMO_CLAIM_LOGIN_PATH : "/login"}
          className="tt-button tt-focus"
          data-variant="text"
          data-size="lg"
        >
          Back to log in
        </Link>
      </AuthCard>
    </AuthFrame>
  );
}
