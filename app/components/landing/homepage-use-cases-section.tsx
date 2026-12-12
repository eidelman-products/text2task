import Link from "next/link";
import {
  getUseCaseBySlug,
  type UseCaseSlug,
} from "@/app/lib/use-cases";
import { ArrowRightIcon } from "./marketing-icons";

/** Six use cases, each linking to its existing SEO page, with a short hook. */
const selectedUseCases = [
  { slug: "web-designers", hook: "Feedback, mobile fixes, copy" },
  { slug: "wordpress-freelancers", hook: "Plugins, Elementor, forms" },
  { slug: "graphic-designers", hook: "Revision notes, brand assets" },
  { slug: "social-media-managers", hook: "Posts, captions, approvals" },
  { slug: "project-managers", hook: "Scope changes, blockers" },
  { slug: "small-agencies", hook: "Website and campaign requests" },
] as const satisfies readonly { slug: UseCaseSlug; hook: string }[];

function getSelectedUseCases() {
  return selectedUseCases.map(({ slug, hook }) => {
    const useCase = getUseCaseBySlug(slug);

    if (!useCase) {
      throw new Error(`Homepage Use Case not found in registry: ${slug}`);
    }

    return { slug: useCase.slug, label: useCase.listing.label, hook };
  });
}

export default function HomepageUseCasesSection() {
  const useCases = getSelectedUseCases();

  return (
    <section
      id="use-cases"
      aria-labelledby="homepage-use-cases-heading"
      className="mk-container mk-section mk-use-cases"
    >
      <div className="mk-section-head">
        <h2 id="homepage-use-cases-heading" className="mk-h2" data-size="sm">
          Made for people who work with clients
        </h2>
      </div>

      <ul className="mk-tiles">
        {useCases.map((useCase) => (
          <li key={useCase.slug}>
            <Link href={`/use-cases/${useCase.slug}`} className="mk-tile">
              <span>{useCase.label}</span>
              <span>{useCase.hook}</span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mk-tiles-more">
        <Link href="/use-cases" className="mk-text-link mk-card-more">
          Explore all use cases <ArrowRightIcon size={14} />
        </Link>
      </p>
    </section>
  );
}
