import Link from "next/link";
import HomepageCtaLink from "./homepage-cta-link.client";
import HomepageSignupCta, { HomepageClosingLine } from "./homepage-signup-cta.client";

type HomepageFinalCtaSectionProps = Readonly<{
  liveDemoEnabled?: boolean;
  freeActions: number;
}>;

export default function HomepageFinalCtaSection({
  liveDemoEnabled = false,
  freeActions,
}: HomepageFinalCtaSectionProps) {
  return (
    <section aria-labelledby="homepage-final-cta-heading" className="mk-container mk-final">
      <div className="mk-dark">
        <h2 id="homepage-final-cta-heading" className="mk-h2">
          Turn your next client message into a project
        </h2>
        <HomepageClosingLine freeActions={freeActions} />

        <div className="mk-cta-row">
          <HomepageSignupCta
            trackingEvent="final_create_workspace_click"
            className="mk-btn mk-btn-primary"
          />

          {liveDemoEnabled ? (
            <HomepageCtaLink
              href="#homepage-live-demo"
              scrollToLiveDemo
              trackingEvent="final_live_demo_click"
              className="mk-btn mk-btn-on-dark"
            >
              Try the live demo
            </HomepageCtaLink>
          ) : (
            <Link href="#how-it-works" className="mk-btn mk-btn-on-dark">
              See how it works
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
