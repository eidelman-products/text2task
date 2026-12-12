import { ArrowDownIcon, CheckIcon } from "./marketing-icons";

const draftTasks = [
  "Add holiday menu section",
  "Replace homepage hero photo",
  "Fix contact form email delivery",
] as const;

/**
 * "Product in action" illustration, built in code rather than a screenshot
 * so it never shows stale dates. It is an example, not live data.
 */
export default function HomepageProductVisual() {
  return (
    <figure className="mk-product" aria-labelledby="homepage-product-visual-caption">
      <figcaption id="homepage-product-visual-caption" className="sr-only">
        Example: a client WhatsApp message turned into a project draft that
        you review before saving.
      </figcaption>

      <div className="mk-message">
        <div className="mk-message-meta">
          <span className="mk-avatar" aria-hidden="true">M</span>
          Maya · Sweet Corner Bakery · WhatsApp
        </div>
        <p>
          Hi! Can you update our homepage by Friday? We need the holiday menu,
          a new hero photo, and the contact form isn&apos;t sending emails.
          Budget is around $900. Thanks!
        </p>
      </div>

      <div className="mk-ai-note">
        <ArrowDownIcon />
        Drafted by AI · you review before saving
      </div>

      <div className="mk-draft">
        <div className="mk-draft-head">
          <div className="mk-draft-row">
            <span className="mk-draft-label">Review before saving</span>
            <span className="mk-pill" data-tone="brand">Existing client</span>
          </div>
          <div className="mk-draft-title">Sweet Corner Bakery — Homepage update</div>
          <ul className="mk-draft-fields" aria-label="Project details">
            <li className="mk-chip" data-tone="neutral">
              <span className="mk-avatar" data-size="xs" aria-hidden="true">SC</span>
              Sweet Corner Bakery
            </li>
            <li className="mk-chip" data-tone="warning">Due Friday</li>
            <li className="mk-chip" data-tone="neutral">Budget $900</li>
            <li className="mk-chip" data-tone="danger">High priority</li>
          </ul>
        </div>

        <ul className="mk-draft-tasks" aria-label="Tasks">
          {draftTasks.map((task) => (
            <li key={task}>
              <span className="mk-tick" aria-hidden="true">
                <CheckIcon size={11} strokeWidth={3} />
              </span>
              {task}
            </li>
          ))}
        </ul>

        <div className="mk-draft-foot" aria-hidden="true">
          <span className="mk-fake-btn">Edit</span>
          <span className="mk-fake-btn" data-variant="primary">
            Save project · {draftTasks.length} tasks
          </span>
        </div>
      </div>
    </figure>
  );
}
