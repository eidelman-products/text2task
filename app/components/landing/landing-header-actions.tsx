"use client";

import Link from "next/link";
import { useSignedInHint, WORKSPACE_LABEL, WORKSPACE_PATH } from "./signed-in-hint";

/** Header actions that switch to one workspace link for signed-in visitors. */
export default function LandingHeaderActions() {
  const signedIn = useSignedInHint();

  if (signedIn) {
    return (
      <div className="mk-header-actions">
        <Link href={WORKSPACE_PATH} prefetch={false} className="mk-btn mk-btn-primary mk-btn-sm">
          {WORKSPACE_LABEL}
        </Link>
      </div>
    );
  }

  return (
    <div className="mk-header-actions">
      <Link href="/login" className="mk-header-login">
        Log in
      </Link>
      <Link href="/signup" className="mk-btn mk-btn-primary mk-btn-sm">
        Start for free
      </Link>
    </div>
  );
}
