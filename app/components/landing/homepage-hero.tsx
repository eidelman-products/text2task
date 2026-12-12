import Link from "next/link";
import HomepageCtaLink from "./homepage-cta-link.client";
import HomepageProductVisual from "./homepage-product-visual";
import { ArrowRightIcon, CheckIcon, SparkleIcon } from "./marketing-icons";

type HomepageHeroProps = Readonly<{
  liveDemoEnabled?: boolean;
  freeActions: number;
}>;

export default function HomepageHero({
  liveDemoEnabled = false,
  freeActions,
}: HomepageHeroProps) {
  const trustItems = [
    ...(liveDemoEnabled ? ["No signup for the demo"] : []),
    "No inbox connection",
    `${freeActions} free AI actions`,
  ];

  return (
    <section className="mk-hero" aria-labelledby="homepage-hero-heading">
      <div className="mk-container mk-hero-grid">
        <div className="mk-hero-copy">
          <span className="mk-pill mk-hero-badge" data-tone="ai">
            <SparkleIcon />
            For freelancers and small studios
          </span>

          <h1 id="homepage-hero-heading" className="mk-h1">
            Turn client messages into organized projects. Without retyping.
          </h1>

          <p className="mk-lead">
            Paste an email or WhatsApp message, or drop a screenshot. Text2Task
            drafts the project with tasks, deadline, priority and budget, and
            nothing is saved until you approve it.
          </p>

          <div className="mk-cta-row">
            {liveDemoEnabled ? (
              <>
                <HomepageCtaLink
                  href="#homepage-live-demo"
                  scrollToLiveDemo
                  trackingEvent="hero_live_demo_click"
                  className="mk-btn mk-btn-primary"
                >
                  Try the live demo
                  <ArrowRightIcon />
                </HomepageCtaLink>
                <HomepageCtaLink
                  href="/signup"
                  trackingEvent="hero_create_workspace_click"
                  className="mk-btn mk-btn-secondary"
                >
                  Create free workspace
                </HomepageCtaLink>
              </>
            ) : (
              <>
                <HomepageCtaLink
                  href="/signup"
                  trackingEvent="hero_create_workspace_click"
                  className="mk-btn mk-btn-primary"
                >
                  Create free workspace
                  <ArrowRightIcon />
                </HomepageCtaLink>
                <Link href="#how-it-works" className="mk-btn mk-btn-secondary">
                  See how it works
                </Link>
              </>
            )}
          </div>

          <ul className="mk-trust" aria-label="Before you start">
            {trustItems.map((item) => (
              <li key={item}>
                <CheckIcon size={16} />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <HomepageProductVisual />
      </div>
    </section>
  );
}
