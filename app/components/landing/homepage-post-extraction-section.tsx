import Link from "next/link";
import { ArrowRightIcon } from "./marketing-icons";

type Feature = Readonly<{
  title: string;
  description: string;
  example?: Readonly<{ label: string; tone: "ai" | "danger" | "brand" }>;
  href?: string;
}>;

const features: readonly Feature[] = [
  {
    title: "Client updates, applied with care",
    description:
      "Paste the client's follow-up. See each change before it applies, and undo if needed.",
    example: { label: "Budget: $650 → $785 (+$135)", tone: "ai" },
    href: "/features/client-feedback-to-tasks",
  },
  {
    title: "Projects that show what's urgent",
    description:
      "List and board views, grouped by deadline, with a colour for every client.",
    example: { label: "1 day overdue", tone: "danger" },
    href: "/solutions/freelancer-project-management-software",
  },
  {
    title: "A private link for your client",
    description:
      "Share progress and choose exactly what they see. Optional PIN and messages.",
    example: { label: "2 of 3 complete", tone: "brand" },
    href: "/features/client-project-tracker",
  },
  {
    title: "Work calendar",
    description: "Project and task deadlines in month and week views.",
    href: "/features/project-deadline-calendar",
  },
  {
    title: "Files and notes in one place",
    description: "Attach briefs, assets and links to the project they belong to.",
  },
  {
    title: "History you can trust",
    description: "Every change recorded with what changed and when.",
  },
];

/** Features: everything after the first request. Keeps the #features anchor. */
export default function HomepagePostExtractionSection() {
  return (
    <section
      id="features"
      aria-labelledby="homepage-features-heading"
      className="mk-band"
    >
      <div className="mk-container mk-section">
        <div className="mk-section-head">
          <h2 id="homepage-features-heading" className="mk-h2">
            Everything after the first request
          </h2>
        </div>

        <ul className="mk-grid mk-plain-list" data-cols="3">
          {features.map((feature) => {
            const body = (
              <>
                <h3 className="mk-h3">
                  {feature.title}
                </h3>
                <p className="mk-small">{feature.description}</p>
                {feature.example ? (
                  <span className="mk-chip" data-tone={feature.example.tone}>
                    {feature.example.label}
                  </span>
                ) : null}
                {feature.href ? (
                  <span className="mk-card-more">
                    Explore <ArrowRightIcon size={13} />
                  </span>
                ) : null}
              </>
            );

            return (
              <li key={feature.title} className="mk-fill-item">
                {feature.href ? (
                  <Link href={feature.href} className="mk-card mk-card-fill">
                    {body}
                  </Link>
                ) : (
                  <div className="mk-card mk-card-fill">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
