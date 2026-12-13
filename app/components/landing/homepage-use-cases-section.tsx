import Link from "next/link";
import type { ReactNode } from "react";
import {
  getUseCaseBySlug,
  type UseCaseSlug,
} from "@/app/lib/use-cases";
import { ArrowRightIcon } from "./marketing-icons";

type UseCaseTone = "brand" | "success" | "violet" | "orange" | "teal" | "danger";

/** Six use cases, each linking to its existing SEO page. Titles are the homepage copy. */
const selectedUseCases = [
  {
    slug: "web-designers",
    title: "Web designers",
    description:
      "Feedback rounds, mobile fixes and copy changes become a clear task list.",
    tone: "brand",
    icon: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
  },
  {
    slug: "wordpress-freelancers",
    title: "WordPress freelancers",
    description:
      "Plugin, Elementor and form requests turn into maintenance work you can track.",
    tone: "success",
    icon: (
      <>
        <path d="M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0z" />
        <path d="M12 18v3" />
      </>
    ),
  },
  {
    slug: "graphic-designers",
    title: "Graphic designers",
    description:
      "Revision notes and brand assets become one design plan with deadlines.",
    tone: "violet",
    icon: (
      <>
        <path d="M12 19l7-7 3 3-7 7z" />
        <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18z" />
        <circle cx="11" cy="11" r="2" />
      </>
    ),
  },
  {
    slug: "social-media-managers",
    title: "Social media managers",
    description:
      "Posts, captions and approvals from every channel, in one content plan.",
    tone: "orange",
    icon: (
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z" />
    ),
  },
  {
    slug: "project-managers",
    title: "Project managers",
    description:
      "Scope changes, blockers and approvals, reviewed before they touch the plan.",
    tone: "teal",
    icon: (
      <>
        <rect x="3" y="4" width="5" height="16" rx="1" />
        <rect x="10" y="4" width="5" height="10" rx="1" />
        <rect x="17" y="4" width="4" height="13" rx="1" />
      </>
    ),
  },
  {
    slug: "small-agencies",
    title: "Small agencies",
    description:
      "Website and campaign requests from many clients, organized for the whole team.",
    tone: "danger",
    icon: (
      <>
        <circle cx="9" cy="8" r="3" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M3 20c.8-3.5 3.2-5 6-5s5.2 1.5 6 5M15 15.5c2.4.1 4.4 1.5 5 4.5" />
      </>
    ),
  },
] as const satisfies readonly {
  slug: UseCaseSlug;
  title: string;
  description: string;
  tone: UseCaseTone;
  icon: ReactNode;
}[];

function getSelectedUseCases() {
  return selectedUseCases.map(({ slug, title, description, tone, icon }) => {
    const useCase = getUseCaseBySlug(slug);

    if (!useCase) {
      throw new Error(`Homepage Use Case not found in registry: ${slug}`);
    }

    return {
      slug: useCase.slug,
      title,
      description,
      tone,
      icon,
    };
  });
}

export default function HomepageUseCasesSection() {
  const useCases = getSelectedUseCases();

  return (
    <section
      id="use-cases"
      aria-labelledby="homepage-use-cases-heading"
      className="mk-container mk-section mk-uc"
    >
      <div className="mk-uc-intro">
        <h2 id="homepage-use-cases-heading" className="mk-h2">
          Made for people who work with clients
        </h2>
        <p className="mk-text">
          If your work arrives as messages, screenshots and &ldquo;one more
          thing&rdquo;, Text2Task turns it into a plan you can follow.
        </p>
        <Link href="/use-cases" className="mk-text-link mk-card-more">
          Explore all use cases <ArrowRightIcon size={14} />
        </Link>
      </div>

      <ul className="mk-uc-list mk-plain-list">
        {useCases.map((useCase) => (
          <li key={useCase.slug}>
            <Link href={`/use-cases/${useCase.slug}`} className="mk-uc-item">
              <span className="mk-uc-icon" data-tone={useCase.tone} aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  focusable="false"
                >
                  {useCase.icon}
                </svg>
              </span>
              <span className="mk-uc-title">{useCase.title}</span>
              <span className="mk-uc-desc">{useCase.description}</span>
              <span className="mk-uc-link" aria-hidden="true">
                See how <ArrowRightIcon size={13} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
