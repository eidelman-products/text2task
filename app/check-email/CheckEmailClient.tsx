"use client";

import { AuthCard, AuthFrame, AuthNotice } from "../components/auth/auth-shell";
import { Button } from "../components/ui/primitives";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  parseHomepageDemoClaimAuthIntent,
  type HomepageDemoClaimAuthIntent,
} from "@/lib/auth/homepage-demo-auth-intent";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getAuthPathWithHomepageDemoClaimIntent(
  path: "/login" | "/signup",
  homepageDemoClaimIntent: HomepageDemoClaimAuthIntent | null
) {
  if (homepageDemoClaimIntent === null) {
    return path;
  }

  const query = new URLSearchParams({
    intent: HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  });

  return `${path}?${query.toString()}`;
}

export default function CheckEmailClient({ email: initialEmail }: { email: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const homepageDemoClaimIntent = parseHomepageDemoClaimAuthIntent(
    searchParams.getAll("intent")
  );
  const linkError =
    error === "confirmation_failed"
      ? "We couldn’t finish logging you in. You may have opened this link in a different browser. Your email may already be confirmed. Try logging in where you started."
      : error === "invalid_link"
        ? "This link is incomplete. Open the full link in your latest email."
        : error === "link_rejected"
          ? "This link may have expired or already been used. Try logging in, or request a new link."
          : null;

  const [resendEmail, setResendEmail] = useState("");
  const [resendStatus, setResendStatus] = useState<
    "idle" | "sending" | "success" | "error"
  >("idle");
  const [resendMessage, setResendMessage] = useState("");
  const [coolingDown, setCoolingDown] = useState(false);

  const displayEmail = initialEmail || "your email";
  const shouldShowEmailInput = !initialEmail;

  async function handleResendConfirmation() {
    const email = (initialEmail || resendEmail).trim().toLowerCase();

    if (!email || !isValidEmail(email)) {
      setResendStatus("error");
      setResendMessage("Enter a valid email address.");
      return;
    }

    setResendStatus("sending");
    setResendMessage("");

    try {
      const response = await fetch("/api/auth/resend-confirmation", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          ...(homepageDemoClaimIntent === null
            ? {}
            : { intent: homepageDemoClaimIntent }),
        }),
      });

      if (!response.ok) {
        throw new Error("Unable to resend confirmation email.");
      }

      setResendStatus("success");
      setResendMessage(
        "If this email still needs confirmation, we sent a new link."
      );
      setCoolingDown(true);

      window.setTimeout(() => {
        setCoolingDown(false);
      }, 60000);
    } catch {
      setResendStatus("error");
      setResendMessage(
        "We couldn\u2019t send a new confirmation email. Please try again."
      );
    }
  }

  return (
    <AuthFrame
      footer={
        <>
          <Link
            href={getAuthPathWithHomepageDemoClaimIntent("/signup", homepageDemoClaimIntent)}
            className="tt-auth-muted-link"
          >
            Back to sign up
          </Link>
          <p>
            Didn&apos;t receive it? Check your spam folder or contact{" "}
            <a href="mailto:support@text2task.com" className="tt-auth-link">
              support@text2task.com
            </a>
            .
          </p>
        </>
      }
    >
      <AuthCard
        align="center"
        demo={homepageDemoClaimIntent !== null}
        title={linkError ? "Check your email link" : "Check your email"}
        lead={linkError ?? (
          <>
            We sent a confirmation link to{" "}
            <strong style={{ overflowWrap: "anywhere" }}>{displayEmail}</strong>.
          </>
        )}
      >
        {!linkError && (
          <p className="tt-auth-small">
            {homepageDemoClaimIntent === null
              ? "Check your inbox and click the confirmation link to activate your account."
              : "Your project is ready. Confirm your email to continue saving it."}
          </p>
        )}
        {homepageDemoClaimIntent && (
          <Link href="/login?intent=homepage-demo-claim" prefetch={false} className="tt-auth-link">
            Already confirmed on another device? Log in here to save your project.
          </Link>
        )}

        <div className="tt-auth-actions">
          {shouldShowEmailInput ? (
            <div className="tt-field" style={{ textAlign: "start" }}>
              <label htmlFor="resend-email">Email address</label>
              <input
                id="resend-email"
                type="email"
                value={resendEmail}
                onChange={(event) => {
                  setResendEmail(event.target.value);
                  if (resendStatus === "error") {
                    setResendStatus("idle");
                    setResendMessage("");
                  }
                }}
                placeholder="you@example.com"
                autoComplete="email"
                className="tt-control tt-focus"
              />
            </div>
          ) : null}

          <Button
            variant="secondary"
            size="lg"
            loading={resendStatus === "sending"}
            disabled={coolingDown}
            onClick={handleResendConfirmation}
          >
            {resendStatus === "sending"
              ? "Sending…"
              : "Resend confirmation email"}
          </Button>

          {resendMessage ? (
            <AuthNotice tone={resendStatus === "success" ? "success" : "error"}>
              {resendMessage}
            </AuthNotice>
          ) : null}

          <Button
            size="lg"
            onClick={() =>
              router.push(
                getAuthPathWithHomepageDemoClaimIntent(
                  "/login",
                  homepageDemoClaimIntent
                )
              )
            }
          >
            Log in
          </Button>
        </div>
      </AuthCard>
    </AuthFrame>
  );
}
