"use client";

import Link from "next/link";

import { useSignedInHint, WORKSPACE_LABEL, WORKSPACE_PATH } from "@/app/components/landing/signed-in-hint";

export const HOME_LABEL = "Go to homepage";

/**
 * Recovery link for not-found and error screens. Signed-in visitors (session
 * cookie present) go to their workspace; everyone else goes home. The hint is
 * display-only: /dashboard still verifies the session itself.
 */
export function HomeOrWorkspaceLink({ variant }: { variant: "primary" | "text" }) {
  const signedIn = useSignedInHint();
  const href = signedIn ? WORKSPACE_PATH : "/";
  const label = signedIn ? WORKSPACE_LABEL : HOME_LABEL;

  if (variant === "primary") {
    return (
      <Link href={href} className="tt-button tt-focus" data-variant="primary" data-size="lg">
        {label}
      </Link>
    );
  }

  return (
    <Link href={href} className="tt-auth-link">
      {label}
    </Link>
  );
}
