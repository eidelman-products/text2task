import {
  getPublicCustomerStories,
  type PublicCustomerStory,
} from "@/lib/customer-stories/public-customer-stories.server";

/**
 * Testimonials. Renders only approved quotes from public_customer_stories
 * (never hardcoded text) and renders nothing when there are none.
 */
export default async function HomepageCustomerStoriesSection() {
  let stories: PublicCustomerStory[];

  try {
    stories = await getPublicCustomerStories(3);
  } catch (error) {
    console.error("Homepage customer stories unavailable:", error);
    return null;
  }

  if (stories.length === 0) {
    return null;
  }

  const visibleStories = stories.slice(0, 2);

  return (
    <section
      className="mk-section mk-stories"
      aria-labelledby="homepage-customer-stories-heading"
    >
      <div className="mk-container">
        <div className="mk-section-head">
          <h2 id="homepage-customer-stories-heading" className="mk-h2">
            From people using it every week
          </h2>
        </div>

        <div className="mk-grid" data-cols="2">
          {visibleStories.map((story) => {
            const role = formatRoleLine(story.roleOrBusinessType);

            return (
              <figure key={story.id} className="mk-quote">
                <blockquote>
                  <p>{story.feedbackText}</p>
                </blockquote>
                <figcaption>
                  <span className="mk-quote-avatar" aria-hidden="true">
                    {getInitials(story.displayName)}
                  </span>
                  <span className="mk-quote-name">
                    <span>{story.displayName}</span>
                    {role ? <span>{role}</span> : null}
                  </span>
                </figcaption>
              </figure>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function formatRoleLine(roleOrBusinessType: string | null): string | null {
  const cleanRole = roleOrBusinessType?.trim();

  return cleanRole ? cleanRole : null;
}

function getInitials(displayName: string) {
  const cleanName = String(displayName || "").trim();

  if (!cleanName) return "EU";

  const parts = cleanName.match(/[\p{L}\p{N}]+/gu) ?? [];
  const [firstPart, secondPart] = parts;
  const initials = `${getFirstUnicodeCharacter(firstPart)}${getFirstUnicodeCharacter(
    secondPart
  )}`.toUpperCase();

  return initials || "EU";
}

function getFirstUnicodeCharacter(value: string | undefined): string {
  if (!value) return "";

  return Array.from(value)[0] ?? "";
}
