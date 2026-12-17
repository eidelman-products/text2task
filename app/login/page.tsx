import { AuthCard, AuthDivider, AuthFrame, AuthNotice, SupportLine } from "../components/auth/auth-shell";
import { confirmationEmail } from "@/lib/auth/confirmation-email.server";
import Link from "next/link";
import type { Metadata } from "next";
import { GoogleAuthButton } from "../components/auth/google-auth-button";
import {
  HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  parseHomepageDemoClaimAuthIntent,
  type HomepageDemoClaimAuthIntent,
} from "@/lib/auth/homepage-demo-auth-intent";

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
  confirmed?: string;
  reset?: string;
  intent?: string | string[];
};

type PageProps = {
  searchParams?: Promise<SearchParams>;
};

function getErrorMessage(error?: string) {
  switch (error) {
    case "invalid_credentials":
      return "The email or password is incorrect.";
    case "email_not_confirmed":
      return "Please confirm your email before logging in. We sent you a confirmation link.";
    case "invalid_confirmation_link":
      return "This link is incomplete. Open the full link in your latest email.";
    case "confirmation_failed":
      return "We couldn’t finish logging you in. Try logging in again or contact support@text2task.com.";
    case "recovery_verifier":
      return "Request a fresh reset link and open it in the same browser where you requested it.";
    case "recovery_rejected":
      return "This link may have expired or already been used. Request a new password reset link.";
    case "recovery_failed":
      return "We couldn’t finish your password reset. Request a new link or contact support@text2task.com.";
    case "oauth_start_failed":
      return "We couldn’t start logging in with Google. Please try again.";
    case "oauth_cancelled":
      return "Logging in with Google was cancelled.";
    case "oauth_callback_failed":
      return "We couldn’t finish logging in with Google. Please try again.";
    case "oauth_missing_email":
      return "Google did not return an email address. Please use another account.";
    case "account_link_conflict":
      return "This email is already linked to a different login method. Please log in with email and password, or contact support.";
    default:
      return "";
  }
}

function getAuthPathWithHomepageDemoClaimIntent(
  path: "/check-email" | "/forgot-password" | "/signup",
  homepageDemoClaimIntent: HomepageDemoClaimAuthIntent | null
) {
  const query = new URLSearchParams();

  if (homepageDemoClaimIntent !== null) {
    query.set("intent", HOMEPAGE_DEMO_CLAIM_AUTH_INTENT);
  }

  const queryString = query.toString();

  return queryString ? `${path}?${queryString}` : path;
}

export default async function LoginPage({ searchParams }: PageProps) {
  const params = (await searchParams) ?? {};
  const errorMessage = getErrorMessage(params.error);
  const confirmed = params.confirmed === "1";
  const reset = params.reset === "1";
  const email = params.error === "email_not_confirmed" ? await confirmationEmail("/login") : "";
  const homepageDemoClaimIntent = parseHomepageDemoClaimAuthIntent(
    params.intent
  );
  const checkEmailHref = getAuthPathWithHomepageDemoClaimIntent(
    "/check-email",
    homepageDemoClaimIntent
  );
  const signupHref = getAuthPathWithHomepageDemoClaimIntent(
    "/signup",
    homepageDemoClaimIntent
  );
  const showCheckEmailLink = params.error === "email_not_confirmed";

  return (
    <AuthFrame
      footer={
        <>
          <p>
            Don&apos;t have an account?{" "}
            <Link href={signupHref} className="tt-auth-link">
              Sign up
            </Link>
          </p>
          <Link href="/" className="tt-auth-muted-link">
            Back to home
          </Link>
          <SupportLine />
        </>
      }
    >
      <AuthCard
        title="Log in to Text2Task"
        lead="Continue managing your client requests, projects, deadlines, and follow-ups from your workspace."
        demo={homepageDemoClaimIntent !== null}
      >
        {confirmed ? (
          <AuthNotice tone="success">
            Email confirmed successfully. You can log in now.
          </AuthNotice>
        ) : null}

        {reset ? (
          <AuthNotice tone="success">
            Password updated successfully. Log in with your new password.
          </AuthNotice>
        ) : null}

        {errorMessage ? <AuthNotice tone="error">{errorMessage}</AuthNotice> : null}

        {showCheckEmailLink ? (
          <Link
            href={checkEmailHref}
            className="tt-button tt-focus"
            data-variant="secondary"
            data-size="lg"
          >
            Open confirmation instructions
          </Link>
        ) : null}

        <GoogleAuthButton
          label="Continue with Google"
          next="/dashboard"
          homepageDemoClaimIntent={homepageDemoClaimIntent}
        />

        <AuthDivider label="or log in with email" />

        <form
          id="login-form"
          action="/api/auth/login"
          method="post"
          className="tt-auth-form"
        >
          {homepageDemoClaimIntent !== null ? (
            <input
              type="hidden"
              name="intent"
              value={homepageDemoClaimIntent}
            />
          ) : null}

          <div className="tt-field">
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              defaultValue={email}
              className="tt-control tt-focus"
            />
          </div>

          <div className="tt-field">
            <div className="tt-auth-label-row">
              <label htmlFor="password">Password</label>
              <Link href={getAuthPathWithHomepageDemoClaimIntent("/forgot-password", homepageDemoClaimIntent)} className="tt-auth-link">
                Forgot password?
              </Link>
            </div>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Your password"
              className="tt-control tt-focus"
            />
          </div>

          <button
            id="login-submit"
            type="submit"
            className="tt-button tt-focus"
            data-variant="primary"
            data-size="lg"
          >
            Log in
          </button>
        </form>

        <script
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                const form = document.getElementById("login-form");
                const submitButton = document.getElementById("login-submit");

                if (!form || !submitButton) return;

                form.addEventListener("submit", (event) => {
                  if (!form.checkValidity()) return;

                  if (form.dataset.submitting === "true") {
                    event.preventDefault();
                    return;
                  }

                  form.dataset.submitting = "true";
                  submitButton.disabled = true;
                  submitButton.textContent = "Logging in...";
                });
              })();
            `,
          }}
        />
      </AuthCard>
    </AuthFrame>
  );
}
