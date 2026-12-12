import Link from "next/link";
import HomepageCtaLink from "./homepage-cta-link.client";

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
        <p>Start free with {freeActions} AI actions. No credit card.</p>

        <div className="mk-cta-row">
          <HomepageCtaLink
            href="/signup"
            trackingEvent="final_create_workspace_click"
            className="mk-btn mk-btn-primary"
          >
            Create free workspace
          </HomepageCtaLink>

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
