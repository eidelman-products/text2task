import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/customer-stories/public/route";
import HomepageCustomerStoriesSection from "@/app/components/landing/homepage-customer-stories-section";

vi.mock("next/cache", () => ({ unstable_cache: <T>(callback: T) => callback }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses the view for both public surfaces and preserves the story output", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stories.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-public-key");
  const fetchStories = vi.fn<typeof fetch>().mockImplementation(async () => Response.json([{
    id: "story-test-id",
    display_name: "Fixture Tester",
    role_or_business_type: "Fixture role",
    feedback_text: "This is a synthetic customer story.",
  }]));
  vi.stubGlobal("fetch", fetchStories);

  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ stories: [{
    id: "story-test-id",
    displayName: "Fixture Tester",
    roleOrBusinessType: "Fixture role",
    feedbackText: "This is a synthetic customer story.",
  }] });
  const section = await HomepageCustomerStoriesSection();
  const html = renderToStaticMarkup(section);
  expect(html).toContain("Fixture Tester");
  expect(html).toContain("Fixture role");
  expect(html).toContain("This is a synthetic customer story.");

  expect(fetchStories).toHaveBeenCalledTimes(2);
  // The API route and the homepage testimonial switcher both ask for at most six.
  for (const [index, limit] of ["6", "6"].entries()) {
    const [input, options] = fetchStories.mock.calls[index];
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.pathname).toBe("/rest/v1/public_customer_stories");
    expect(url.searchParams.get("select")).toBe("id,display_name,role_or_business_type,feedback_text");
    expect(url.searchParams.get("order")).toBe("is_featured.desc,approved_at.desc,created_at.desc");
    expect(url.searchParams.get("limit")).toBe(limit);
    expect(new Headers(options?.headers).get("apikey")).toBe("test-public-key");
  }
});
