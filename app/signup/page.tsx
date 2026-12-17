"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { GoogleAuthButton } from "../components/auth/google-auth-button";
import { AuthCard, AuthDivider, AuthFrame, AuthNotice, SupportLine } from "../components/auth/auth-shell";
import { Button } from "../components/ui/primitives";
import { LoadingState } from "../components/ui/loading-state";
import type React from "react";
import {
  HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH,
  HOMEPAGE_DEMO_CLAIM_LOGIN_PATH,
  parseHomepageDemoClaimAuthIntent,
} from "@/lib/auth/homepage-demo-auth-intent";

function getSafeImmediateSignupDestination(destination: unknown) {
  if (
    destination === "/dashboard" ||
    destination === "/api/billing/continue" ||
    destination === HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH
  ) {
    return destination;
  }

  return "/dashboard";
}

function getSignupErrorMessage(data: unknown) {
  if (!data || typeof data !== "object" || !("error" in data)) {
    return "We couldn’t sign you up. Please try again.";
  }

  const error = data.error;

  return typeof error === "string" && error.trim()
    ? error
    : "We couldn’t sign you up. Please try again.";
}

function getImmediateSignupDestination(data: unknown) {
  if (
    !data ||
    typeof data !== "object" ||
    !("needsEmailConfirmation" in data) ||
    data.needsEmailConfirmation !== false
  ) {
    return null;
  }

  return getSafeImmediateSignupDestination(
    "destination" in data ? data.destination : null
  );
}

function SignupPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const homepageDemoClaimIntent = parseHomepageDemoClaimAuthIntent(
    searchParams.getAll("intent")
  );
  const loginHref =
    homepageDemoClaimIntent === null
      ? "/login"
      : HOMEPAGE_DEMO_CLAIM_LOGIN_PATH;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [generatedMessage, setGeneratedMessage] = useState("");

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setGeneratedMessage("");

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          password,
          ...(homepageDemoClaimIntent === null
            ? {}
            : { intent: homepageDemoClaimIntent }),
        }),
      });

      const data: unknown = await res.json();

      if (!res.ok) {
        setError(getSignupErrorMessage(data));
        return;
      }

      const immediateDestination = getImmediateSignupDestination(data);

      if (immediateDestination) {
        if (immediateDestination === "/api/billing/continue") {
          window.location.assign(immediateDestination);
          return;
        }

        router.push(immediateDestination);
        return;
      }

      router.push(homepageDemoClaimIntent
        ? `/check-email?intent=${HOMEPAGE_DEMO_CLAIM_AUTH_INTENT}`
        : "/check-email");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function generateStrongPassword() {
    const chars =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
    let generated = "";

    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
      const values = new Uint32Array(16);
      window.crypto.getRandomValues(values);

      for (let i = 0; i < values.length; i += 1) {
        generated += chars[values[i] % chars.length];
      }
    } else {
      for (let i = 0; i < 16; i += 1) {
        generated += chars.charAt(Math.floor(Math.random() * chars.length));
      }
    }

    setPassword(generated);
    setShowPassword(true);
    setGeneratedMessage("Strong password generated.");
  }

  return (
    <AuthFrame
      footer={
        <>
          <p>
            Already have an account?{" "}
            <Link href={loginHref} className="tt-auth-link">
              Log in
            </Link>
          </p>
          <Link href="/" className="tt-auth-muted-link">
            Back to home
          </Link>
          <SupportLine prompt="Questions?" />
        </>
      }
    >
      <AuthCard
        title="Create your Text2Task workspace"
        lead="Paste a client message, email, note, or screenshot. Text2Task turns it into organized work you can review and save."
        demo={homepageDemoClaimIntent !== null}
      >
        <GoogleAuthButton
          label="Continue with Google"
          next="/dashboard"
          homepageDemoClaimIntent={homepageDemoClaimIntent}
        />

        <AuthDivider label="or sign up with email" />

        <form onSubmit={handleSignup} className="tt-auth-form">
          <div className="tt-field">
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="tt-control tt-focus"
            />
          </div>

          <div className="tt-field">
            <label htmlFor="password">Password</label>
            <div className="tt-auth-password">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Create a strong password"
                required
                minLength={6}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setGeneratedMessage("");
                }}
                className="tt-control tt-focus"
              />
              <Button
                variant="text"
                size="sm"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? "Hide" : "Show"}
              </Button>
            </div>
            <div className="tt-auth-inline">
              <Button variant="text" size="sm" onClick={generateStrongPassword}>
                Suggest strong password
              </Button>
              {generatedMessage ? (
                <span className="tt-field-message" role="status">{generatedMessage}</span>
              ) : null}
            </div>
          </div>

          {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

          <Button type="submit" size="lg" loading={loading}>
            {loading ? "Signing up…" : "Sign up"}
          </Button>
        </form>

        <p className="tt-auth-small">
          Free includes 30 lifetime AI actions. Pro includes 300 per billing
          period for $12.90/month. Either plan can add 100 actions for $5 or 300
          for $12, valid for 12 months. Failed AI actions do not use your
          balance.
        </p>
      </AuthCard>
    </AuthFrame>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <AuthFrame>
          <section className="tt-auth-card" aria-busy="true">
            <LoadingState />
          </section>
        </AuthFrame>
      }
    >
      <SignupPageContent />
    </Suspense>
  );
}
