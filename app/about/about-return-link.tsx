"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";

type ReturnTarget = {
  href: string;
  label: string;
};

const dashboardTarget: ReturnTarget = { href: "/dashboard", label: "Back to dashboard" };

function getReferrerTarget(): ReturnTarget | null {
  if (document.referrer) {
    try {
      const referrerUrl = new URL(document.referrer);

      if (
        referrerUrl.origin === window.location.origin &&
        referrerUrl.pathname.startsWith("/dashboard")
      ) {
        return dashboardTarget;
      }
    } catch {
      // If the referrer cannot be parsed, do not show a dashboard return link.
    }
  }

  return null;
}

// The browser reports one referrer for the lifetime of this document.
function subscribeToReferrer() { return () => {}; }

export default function AboutReturnLink() {
  const searchParams = useSearchParams();
  const referrerTarget = useSyncExternalStore(subscribeToReferrer, getReferrerTarget, () => null);
  const target = searchParams.get("from") === "dashboard" ? dashboardTarget : referrerTarget;

  if (!target) return null;

  return (
    <Link
      href={target.href}
      className="mb-6 inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-sm font-black text-blue-700 transition hover:-translate-y-0.5 hover:border-blue-300 hover:text-slate-950 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"
    >
      <span aria-hidden="true">{"\u2190"}</span>
      <span>{target.label}</span>
    </Link>
  );
}
