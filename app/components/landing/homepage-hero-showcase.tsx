import { PRODUCT_SHOTS } from "@/lib/marketing/product-shots";

import { BrowserFrame, TodayPanel } from "./homepage-app-panels";
import { ZoomableShot } from "./marketing-zoom.client";
import { SparkleIcon } from "./marketing-icons";

export default function HomepageHeroShowcase() {
  return (
    <figure className="mk-hero-shot">
      <figcaption className="sr-only">
        The Text2Task Today view, with a client&apos;s WhatsApp message and the
        project draft Text2Task made from it.
      </figcaption>

      <BrowserFrame url="text2task.com/dashboard">
        <ZoomableShot
          triggerLabel="Open the Today screenshot full screen"
          dialogLabel="Today view, full screen"
          image={PRODUCT_SHOTS.today}
          priority
          sizes="(max-width: 1023px) 100vw, 600px"
        >
          <TodayPanel />
        </ZoomableShot>
      </BrowserFrame>

      <div className="mk-hero-bubble">
        <span className="mk-hero-bubble-from">
          <span className="mk-hero-bubble-avatar" aria-hidden="true">
            M
          </span>
          Maya · Sweet Corner Bakery · WhatsApp
        </span>
        <p>
          Can you update our homepage by Friday? Holiday menu, new hero photo,
          and the contact form isn&apos;t sending emails. Budget ~$900.
        </p>
      </div>

      <div className="mk-hero-draft">
        <span className="mk-hero-draft-label">
          <SparkleIcon size={13} />
          Drafted by AI · review before saving
        </span>
        <span className="mk-hero-draft-title">
          Sweet Corner Bakery — Homepage update
        </span>
        <span className="mk-hero-draft-chips">
          <span className="mk-chip" data-tone="warning">Due Friday</span>
          <span className="mk-chip" data-tone="neutral">$900</span>
          <span className="mk-chip" data-tone="brand">3 tasks</span>
        </span>
        <span className="mk-hero-draft-save" aria-hidden="true">
          Save project
        </span>
      </div>
    </figure>
  );
}
