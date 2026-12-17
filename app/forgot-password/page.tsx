import { AuthCard, AuthFrame, AuthNotice, SupportLine } from "../components/auth/auth-shell";
import { HOMEPAGE_DEMO_CLAIM_LOGIN_PATH, parseHomepageDemoClaimAuthIntent } from "@/lib/auth/homepage-demo-auth-intent";
import Link from "next/link";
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
  intent?: string | string[];
  sent?: string;
  error?: string;
};

type PageProps = {
  searchParams?: Promise<SearchParams>;
};

function getErrorMessage(error?: string) {
  switch (error) {
    case "invalid_email":
      return "Please enter a valid email address.";
    default:
      return "";
  }
}

export default async function ForgotPasswordPage({ searchParams }: PageProps) {
  const params = (await searchParams) ?? {};
  const errorMessage = getErrorMessage(params.error);
  const sent = params.sent === "1";
  const intent = parseHomepageDemoClaimAuthIntent(params.intent);

  return (
    <AuthFrame
      footer={
        <>
          <p>
            New to Text2Task?{" "}
            <Link href="/signup" className="tt-auth-link">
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
        title="Reset your password"
        lead="Enter your email address and we’ll send you a secure link to create a new password."
      >
        {errorMessage ? <AuthNotice tone="error">{errorMessage}</AuthNotice> : null}

        {sent ? (
          <AuthNotice tone="success">
            If an account exists for that email, we sent a reset link.
            Check your inbox for the link.
          </AuthNotice>
        ) : null}

        <form
          id="forgot-password-form"
          action="/api/auth/forgot-password"
          method="post"
          className="tt-auth-form"
        >
          {intent && <input type="hidden" name="intent" value={intent} />}
          <div className="tt-field">
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              required
              placeholder="you@example.com"
              autoComplete="email"
              className="tt-control tt-focus"
            />
          </div>

          <button
            id="forgot-password-submit"
            type="submit"
            className="tt-button tt-focus"
            data-variant="primary"
            data-size="lg"
          >
            Send reset link
          </button>
        </form>

        <script
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                const form = document.getElementById("forgot-password-form");
                const submitButton = document.getElementById("forgot-password-submit");

                if (!form || !submitButton) return;

                form.addEventListener("submit", (event) => {
                  if (!form.checkValidity()) return;

                  if (form.dataset.submitting === "true") {
                    event.preventDefault();
                    return;
                  }

                  form.dataset.submitting = "true";
                  submitButton.disabled = true;
                  submitButton.textContent = "Sending...";
                });
              })();
            `,
          }}
        />

        <p className="tt-auth-small">
          For your security, the reset link is sent only to the email address
          connected to your Text2Task account.
        </p>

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
