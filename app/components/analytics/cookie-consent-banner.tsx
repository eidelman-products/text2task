"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { Button } from "@/app/components/ui/primitives";
import { shouldSkipAnalyticsPath } from "@/lib/analytics/analytics-paths";
import {
  useAnalyticsConsentChoice,
  writeAnalyticsConsentChoice,
} from "@/lib/analytics/analytics-consent";

import "./cookie-consent-banner.css";

/*
  Real browser defect #4 turn -- analytics finding: MicrosoftClarity/
  GoogleAdsTag/ConsentAwareVercelAnalytics/AttributionCapture already all
  gate on shouldSkipAnalyticsPath, so no third-party script or session-
  replay ever actually initializes on /share/** (or /admin, or the
  homepage-demo review path) -- confirmed by direct inspection, not
  assumed. This banner was the one remaining piece that did not share
  that same exclusion: it used its own hand-rolled single-path check
  (only /homepage-demo/review), so it still rendered on /share/** even
  though every actual tracking script there was already suppressed. Now
  reuses the exact same canonical shouldSkipAnalyticsPath check every
  analytics component already uses -- one source of truth for "which
  paths are analytics-excluded", not a second, drifting copy -- so the
  banner is silent everywhere no analytics can fire, and unchanged
  everywhere it can.
*/
export function CookieConsentBanner() {
  const pathname = usePathname();

  if (shouldSkipAnalyticsPath(pathname)) {
    return null;
  }

  return <CookieConsentBannerContent />;
}

/*
  While the banner shows, the page gets bottom padding equal to the banner's
  height (see cookie-consent-banner.css), so the last card or button on a
  page can always scroll above the banner instead of sitting under it.
*/
export const CONSENT_SPACE_PROPERTY = "--tt-consent-space";

function CookieConsentBannerContent() {
  const consentChoice = useAnalyticsConsentChoice();

  if (consentChoice) {
    return null;
  }

  return <CookieConsentCard />;
}

function CookieConsentCard() {
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const card = cardRef.current;
    const root = document.documentElement;
    if (!card) return;

    const update = () => {
      root.style.setProperty(CONSENT_SPACE_PROPERTY, `${Math.ceil(card.offsetHeight)}px`);
    };
    update();

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(card);

    return () => {
      observer?.disconnect();
      root.style.removeProperty(CONSENT_SPACE_PROPERTY);
    };
  }, []);

  return (
    <section
      ref={cardRef}
      className="tt-consent"
      role="region"
      aria-label="Cookie notice"
    >
      <div className="tt-consent-copy">
        <p className="tt-consent-title">Analytics cookies</p>
        <p>
          Optional analytics help us improve Text2Task. They never store your
          messages, files or project content.{" "}
          <Link href="/privacy" className="tt-consent-link">
            Privacy policy
          </Link>
        </p>
      </div>

      <div className="tt-consent-actions">
        <Button
          variant="secondary"
          size="lg"
          onClick={() => writeAnalyticsConsentChoice("rejected")}
        >
          Reject
        </Button>
        <Button
          variant="secondary"
          size="lg"
          onClick={() => writeAnalyticsConsentChoice("accepted")}
        >
          Accept
        </Button>
      </div>
    </section>
  );
}
