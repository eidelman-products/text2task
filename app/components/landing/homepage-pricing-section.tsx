import Link from "next/link";
import type { MarketingPricing } from "@/lib/billing/marketing-pricing.server";
import HomepageCtaLink from "./homepage-cta-link.client";
import HomepageTrackedAnchor from "./homepage-tracked-anchor.client";
import { ArrowRightIcon } from "./marketing-icons";

/** Pricing summary. Keeps the #pricing anchor that older links point at. */
export default function HomepagePricingSection({
  pricing,
}: Readonly<{ pricing: MarketingPricing }>) {
  const packSummary = pricing.packs
    .map((pack) => `${pack.actions} for ${pack.price}`)
    .join(" or ");

  return (
    <section id="pricing" aria-labelledby="homepage-pricing-heading" className="mk-band">
      <div className="mk-container mk-section">
        <div className="mk-price-head">
          <div className="mk-section-head">
            <h2 id="homepage-pricing-heading" className="mk-h2">
              Simple pricing
            </h2>
            <p className="mk-text">
              One AI action = one message, screenshot or client update
              analysed. Failed actions are free.
            </p>
          </div>
          <Link href="/pricing" className="mk-text-link mk-card-more">
            See full pricing <ArrowRightIcon size={14} />
          </Link>
        </div>

        <div className="mk-grid" data-cols="3">
          <article className="mk-price-card" aria-labelledby="homepage-plan-free">
            <h3 id="homepage-plan-free" className="mk-plan-title">Free</h3>
            <span className="mk-price">$0</span>
            <p className="mk-small">
              {pricing.freeActions} AI actions, once. The whole workspace
              included. No card needed.
            </p>
            <HomepageCtaLink
              href="/signup"
              prefetch={false}
              trackingEvent="homepage_free_plan_click"
              className="mk-btn mk-btn-secondary mk-btn-md"
            >
              Create free workspace
            </HomepageCtaLink>
          </article>

          <article
            className="mk-price-card"
            data-featured="true"
            aria-labelledby="homepage-plan-pro"
          >
            <div className="mk-price-name">
              <h3 id="homepage-plan-pro" className="mk-plan-title">Pro</h3>
              <span className="mk-pill" data-tone="brand">For ongoing client work</span>
            </div>
            <span className="mk-price">
              {pricing.proPrice}
              <small> / month</small>
            </span>
            <p className="mk-small">
              {pricing.proActions} AI actions every billing period, plus CSV
              export. Cancel anytime.
            </p>
            <HomepageTrackedAnchor
              href="/api/billing/start-pro"
              trackingEvent="homepage_pro_plan_click"
              className="mk-btn mk-btn-primary mk-btn-md"
            >
              Start Pro
            </HomepageTrackedAnchor>
          </article>

          <article className="mk-price-card" aria-labelledby="homepage-plan-packs">
            <h3 id="homepage-plan-packs" className="mk-plan-title">
              Need more? Action packs
            </h3>
            <span className="mk-price">from {pricing.lowestPackPrice}</span>
            <p className="mk-small">
              {packSummary}, on any plan. Valid {pricing.packValidityMonths}{" "}
              months, used after your plan&apos;s allowance.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
