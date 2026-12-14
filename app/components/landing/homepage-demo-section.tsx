import { PRODUCT_SHOTS } from "@/lib/marketing/product-shots";

import { TodayPanel } from "./homepage-app-panels";
import { ZoomableShot } from "./marketing-zoom.client";

/** "How it works": three visual steps. Keeps the #how-it-works anchor used site-wide. */
export default function HomepageDemoSection() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="homepage-how-heading"
      className="mk-section"
    >
      <div className="mk-container">
        <div className="mk-section-head" data-align="center">
          <h2 id="homepage-how-heading" className="mk-h2">
            The request is already written. Why type it again?
          </h2>
          <p className="mk-text">
            From a client&apos;s message to an organized project in three steps.
          </p>
        </div>

        <ol className="mk-how mk-plain-list">
          <li className="mk-how-step">
            <div className="mk-how-visual" data-tone="blue" aria-hidden="true">
              <span className="mk-how-msg">
                <span className="mk-how-msg-from" data-tone="success">
                  WhatsApp · Maya
                </span>
                Holiday menu + new hero photo by Friday? Budget ~$900
              </span>
              <span className="mk-how-msg" data-align="end">
                <span className="mk-how-msg-from" data-tone="brand">
                  Email · Dan
                </span>
                Can we move the logo review to Monday?
              </span>
              <span className="mk-how-file">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <circle cx="9" cy="9" r="2" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
                screenshot-brief.png
              </span>
            </div>
            <StepCaption
              number={1}
              tone="brand"
              title="Paste or drop"
              text="Any message, email, note or screenshot. Nothing to connect."
            />
          </li>

          <li className="mk-how-step">
            <div className="mk-how-visual" data-tone="violet" aria-hidden="true">
              <span className="mk-how-draft">
                <span className="mk-how-draft-label">
                  Drafted by AI · review before saving
                </span>
                <span className="mk-how-draft-title">Homepage update</span>
                <span className="mk-how-draft-chips">
                  <span className="mk-chip" data-tone="warning">Due Friday</span>
                  <span className="mk-chip" data-tone="neutral">$900</span>
                </span>
                <span className="mk-how-draft-source">
                  &ldquo;…<b>by Friday</b>? Budget <b>~$900</b>&rdquo;
                </span>
                <span className="mk-how-draft-task">Add holiday menu section</span>
                <span className="mk-how-draft-task">Replace hero photo</span>
              </span>
            </div>
            <StepCaption
              number={2}
              tone="violet"
              title="Check the draft"
              text="Tasks, deadline, budget and client, with the source text highlighted."
            />
          </li>

          <li className="mk-how-step">
            <div className="mk-how-visual" data-tone="green" data-crop="true">
              <ZoomableShot
                triggerLabel="Open the Today screenshot full screen"
                dialogLabel="Today view, full screen"
                image={PRODUCT_SHOTS.today}
                sizes="560px"
                className="mk-how-shot"
              >
                <TodayPanel compact />
              </ZoomableShot>
            </div>
            <StepCaption
              number={3}
              tone="success"
              title="Save and stay on top"
              text="The project lands in your workspace with what's urgent first."
            />
          </li>
        </ol>
      </div>
    </section>
  );
}

function StepCaption({
  number,
  tone,
  title,
  text,
}: Readonly<{
  number: number;
  tone: "brand" | "violet" | "success";
  title: string;
  text: string;
}>) {
  return (
    <div className="mk-how-caption">
      <span className="mk-how-number" data-tone={tone} aria-hidden="true">
        {number}
      </span>
      <div className="mk-how-text">
        <h3 className="mk-how-title">{title}</h3>
        <p className="mk-how-desc">{text}</p>
      </div>
    </div>
  );
}
