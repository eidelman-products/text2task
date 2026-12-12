// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { getMarketingPricing } from "@/lib/billing/marketing-pricing.server";

const storiesMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/customer-stories/public-customer-stories.server", () => ({
  getPublicCustomerStories: storiesMock,
}));

import HomepageCustomerStoriesSection from "./homepage-customer-stories-section";
import HomepageDemoSection from "./homepage-demo-section";
import HomepageFaqSection from "./homepage-faq-section";
import HomepageFinalCtaSection from "./homepage-final-cta-section";
import HomepageHero from "./homepage-hero";
import HomepagePostExtractionSection from "./homepage-post-extraction-section";
import HomepagePricingSection from "./homepage-pricing-section";
import HomepageUseCasesSection from "./homepage-use-cases-section";
import LandingFooter from "./landing-footer";
import LandingHeader from "./landing-header";

const pricing = getMarketingPricing();

/** Visible text runs whose words (3+ letters) are all upper case. */
function findAllCapsText(container: HTMLElement) {
  const offenders: string[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const words = text.match(/\p{L}{3,}/gu) ?? [];
    if (words.length >= 2 && words.every((word) => word === word.toUpperCase())) {
      offenders.push(text);
    }
  }
  return offenders;
}

describe("Homepage hero", () => {
  it("shows the approved headline, both CTAs and the trust line", () => {
    const { container } = render(<HomepageHero liveDemoEnabled freeActions={pricing.freeActions} />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Turn client messages into organized projects. Without retyping.",
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Try the live demo" })).toHaveAttribute(
      "href",
      "#homepage-live-demo"
    );
    expect(screen.getByRole("link", { name: "Create free workspace" })).toHaveAttribute(
      "href",
      "/signup"
    );

    const trust = screen.getByRole("list", { name: "Before you start" });
    expect(within(trust).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "No signup for the demo",
      "No inbox connection",
      `${pricing.freeActions} free AI actions`,
    ]);
    expect(findAllCapsText(container)).toEqual([]);
  });

  it("does not promise a signup-free demo when the live demo is off", () => {
    render(<HomepageHero freeActions={pricing.freeActions} />);

    expect(screen.queryByText("No signup for the demo")).toBeNull();
    expect(screen.queryByRole("link", { name: "Try the live demo" })).toBeNull();
    expect(screen.getByRole("link", { name: "See how it works" })).toHaveAttribute(
      "href",
      "#how-it-works"
    );
  });

  it("builds the product visual in code, with no image and no dated year", () => {
    const { container } = render(<HomepageHero liveDemoEnabled freeActions={pricing.freeActions} />);
    const figure = container.querySelector("figure");

    expect(figure).not.toBeNull();
    expect(figure!.querySelector("img")).toBeNull();
    expect(figure!.textContent).not.toMatch(/20\d\d/);
    expect(figure!.textContent).toContain("Review before saving");
    expect(within(figure!).getByRole("list", { name: "Tasks" }).children).toHaveLength(3);
    expect(within(figure!).getByText("Budget $900")).toBeInTheDocument();
    expect(within(figure!).getByText("High priority")).toBeInTheDocument();
  });
});

describe("Homepage sections", () => {
  it("keeps the anchors that other pages link to", () => {
    const { container } = render(
      <>
        <HomepageDemoSection />
        <HomepagePostExtractionSection />
        <HomepagePricingSection pricing={pricing} />
        <HomepageFaqSection pricing={pricing} />
      </>
    );

    for (const id of ["how-it-works", "features", "pricing", "faq"]) {
      expect(container.querySelector(`#${id}`)).not.toBeNull();
    }
  });

  it("shows three steps and six features with the real product example", () => {
    render(
      <>
        <HomepageDemoSection />
        <HomepagePostExtractionSection />
      </>
    );

    const steps = screen.getAllByRole("list")[0];
    expect(within(steps).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(9);
    expect(screen.getByText("Budget: $650 → $785 (+$135)")).toBeInTheDocument();
  });

  it("links six use cases to their existing pages and keeps the index link", () => {
    const { container } = render(<HomepageUseCasesSection />);
    const tiles = container.querySelectorAll(".mk-tile");

    expect(tiles).toHaveLength(6);
    for (const tile of tiles) {
      expect(tile.getAttribute("href")).toMatch(/^\/use-cases\/[a-z-]+$/);
    }
    expect(container.querySelector('a[href="/use-cases"]')).not.toBeNull();
  });

  it("summarises pricing from the config and links to /pricing", () => {
    render(<HomepagePricingSection pricing={pricing} />);

    expect(screen.getByText(pricing.proPrice, { exact: false })).toBeInTheDocument();
    expect(
      screen.getByText(`${pricing.freeActions} AI actions, once`, { exact: false })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See full pricing" })).toHaveAttribute(
      "href",
      "/pricing"
    );
    expect(screen.getByRole("link", { name: "Start Pro" })).toHaveAttribute(
      "href",
      "/api/billing/start-pro"
    );
  });

  it("answers the control question in the FAQ, now that the separate section is gone", () => {
    render(<HomepageFaqSection pricing={pricing} />);

    expect(
      screen.getByText(/applies only the ones you approve/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`Free includes ${pricing.freeActions} actions`))
    ).toBeInTheDocument();
  });

  it("offers the live demo in the closing CTA only when it is on", () => {
    const { rerender } = render(<HomepageFinalCtaSection liveDemoEnabled freeActions={30} />);
    expect(screen.getByRole("link", { name: "Try the live demo" })).toBeInTheDocument();

    rerender(<HomepageFinalCtaSection freeActions={30} />);
    expect(screen.queryByRole("link", { name: "Try the live demo" })).toBeNull();
  });

  it("uses no all-caps text in the restyled sections", () => {
    const { container } = render(
      <>
        <LandingHeader />
        <HomepageDemoSection />
        <HomepagePostExtractionSection />
        <HomepageUseCasesSection />
        <HomepagePricingSection pricing={pricing} />
        <HomepageFaqSection pricing={pricing} />
        <HomepageFinalCtaSection liveDemoEnabled freeActions={30} />
        <LandingFooter />
      </>
    );

    expect(findAllCapsText(container)).toEqual([]);
  });
});

describe("Testimonials", () => {
  it("renders only the approved stories it was given, at most two", async () => {
    storiesMock.mockResolvedValueOnce([
      { id: "a", displayName: "Fixture One", roleOrBusinessType: "Designer", feedbackText: "First fixture quote." },
      { id: "b", displayName: "Fixture Two", roleOrBusinessType: null, feedbackText: "Second fixture quote." },
      { id: "c", displayName: "Fixture Three", roleOrBusinessType: null, feedbackText: "Third fixture quote." },
    ]);

    const html = renderToStaticMarkup((await HomepageCustomerStoriesSection())!);

    expect(html).toContain("First fixture quote.");
    expect(html).toContain("Second fixture quote.");
    expect(html).not.toContain("Third fixture quote.");
    expect(html.match(/<blockquote>/g)).toHaveLength(2);
  });

  it("hides the section when there are no approved stories", async () => {
    storiesMock.mockResolvedValueOnce([]);
    expect(await HomepageCustomerStoriesSection()).toBeNull();
  });

  it("hides the section when stories cannot be loaded", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    storiesMock.mockRejectedValueOnce(new Error("offline"));
    expect(await HomepageCustomerStoriesSection()).toBeNull();
    consoleError.mockRestore();
  });
});

describe("Header and footer", () => {
  it("point Pricing at /pricing", () => {
    const { container } = render(
      <>
        <LandingHeader current="pricing" />
        <LandingFooter />
      </>
    );

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Pricing" })).toHaveAttribute("aria-current", "page");
    expect(container.querySelectorAll('a[href="/pricing"]')).toHaveLength(2);
    expect(container.querySelector('a[href="/#pricing"]')).toBeNull();
  });
});
