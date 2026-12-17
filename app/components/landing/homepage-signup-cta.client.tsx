"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import HomepageCtaLink, { type HomepageCtaTrackingEvent } from "./homepage-cta-link.client";
import { useSignedInHint, WORKSPACE_LABEL, WORKSPACE_PATH } from "./signed-in-hint";

export const SIGNUP_CTA_LABEL = "Create free workspace";

/**
 * Homepage "Create free workspace" call to action. Signed-in visitors (session
 * cookie present) see "Go to your workspace" instead, with the same styling and
 * no signup tracking. The hint is display-only: /dashboard verifies the session.
 */
export default function HomepageSignupCta({
  trackingEvent,
  className,
  trailing,
}: Readonly<{
  trackingEvent: Extract<HomepageCtaTrackingEvent, "hero_create_workspace_click" | "final_create_workspace_click">;
  className: string;
  trailing?: ReactNode;
}>) {
  const signedIn = useSignedInHint();

  if (signedIn) {
    return (
      <Link href={WORKSPACE_PATH} prefetch={false} className={className}>
        {WORKSPACE_LABEL}
        {trailing}
      </Link>
    );
  }

  return (
    <HomepageCtaLink href="/signup" trackingEvent={trackingEvent} className={className}>
      {SIGNUP_CTA_LABEL}
      {trailing}
    </HomepageCtaLink>
  );
}
