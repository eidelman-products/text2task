// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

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

  it("shows the Today view with the client message and the AI draft on top, and no dated year", () => {
    const { container } = render(<HomepageHero liveDemoEnabled freeActions={pricing.freeActions} />);
    const figure = container.querySelector("figure");

    expect(figure).not.toBeNull();
    // No real screenshot is configured yet, so the Today view is code-drawn.
    expect(figure!.querySelector("img")).toBeNull();
    expect(figure!.textContent).not.toMatch(/20\d\d/);
    expect(figure!.textContent).toContain("Drafted by AI · review before saving");
    expect(figure!.textContent).toContain("Sweet Corner Bakery — Homepage update");
    expect(figure!.textContent).toContain("Maya · Sweet Corner Bakery · WhatsApp");
    expect(
      within(figure!).getByRole("button", { name: "Open the Today screenshot full screen" })
    ).toHaveTextContent("Full screen");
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

  it("shows three visual steps, the third one zoomable", () => {
    const { container } = render(<HomepageDemoSection />);

    const steps = container.querySelector("#how-it-works ol")!;
    expect(within(steps as HTMLElement).getAllByRole("listitem")).toHaveLength(3);
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)
    ).toEqual(["Paste or drop", "Check the draft", "Save and stay on top"]);
    expect(
      screen.getByRole("button", { name: "Open the Today screenshot full screen" })
    ).toBeInTheDocument();
  });

  it("shows six feature tabs with real tab semantics and the product example", async () => {
    const user = userEvent.setup();
    render(<HomepagePostExtractionSection />);

    const tablist = screen.getByRole("tablist", { name: "Product features" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(6);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs.filter((tab) => tab.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName(tabs[0].textContent!);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("text2task.com/dashboard");

    await user.click(tabs[1]);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Budget: $650 → $785 (+$135)");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("text2task.com/dashboard/client-updates");

    await user.keyboard("{ArrowDown}");
    expect(tabs[2]).toHaveFocus();
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(tabs[5]).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(tabs[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(tabs[5]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(tabs[0]).toHaveFocus();
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("links six use cases to their existing pages and keeps the index link", () => {
    const { container } = render(<HomepageUseCasesSection />);
    const tiles = container.querySelectorAll(".mk-uc-item");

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
  const fixtures = [
    { id: "a", displayName: "Fixture One", roleOrBusinessType: "Designer", feedbackText: "First fixture quote." },
    { id: "b", displayName: "Fixture Two", roleOrBusinessType: null, feedbackText: "Second fixture quote." },
    { id: "c", displayName: "Fixture Three", roleOrBusinessType: null, feedbackText: "Third fixture quote." },
  ];

  it("asks for at most six approved stories and features one quote at a time", async () => {
    storiesMock.mockResolvedValueOnce(fixtures);

    const html = renderToStaticMarkup((await HomepageCustomerStoriesSection())!);

    expect(storiesMock).toHaveBeenLastCalledWith(6);
    expect(html).toContain("First fixture quote.");
    expect(html).not.toContain("Second fixture quote.");
    expect(html.match(/<blockquote/g)).toHaveLength(1);
    expect(html).toContain("Fixture One");
    expect(html).toContain("Designer");
  });

  it("switches the featured quote with tab pills and the keyboard", async () => {
    const user = userEvent.setup();
    storiesMock.mockResolvedValueOnce(fixtures);
    render((await HomepageCustomerStoriesSection())!);

    const tablist = screen.getByRole("tablist", { name: "Choose a testimonial" });
    const pills = within(tablist).getAllByRole("tab");
    expect(pills.map((pill) => pill.textContent)).toEqual([
      "Fixture One",
      "Fixture Two",
      "Fixture Three",
    ]);
    expect(pills[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("First fixture quote.");

    await user.click(pills[1]);
    expect(pills[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Second fixture quote.");
    expect(screen.queryByText("First fixture quote.")).toBeNull();

    await user.keyboard("{ArrowRight}");
    expect(pills[2]).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Third fixture quote.");
    await user.keyboard("{Home}");
    expect(pills[0]).toHaveFocus();
    expect(pills[0]).toHaveAttribute("tabindex", "0");
    expect(pills[1]).toHaveAttribute("tabindex", "-1");
  });

  it("hides the pills when there is only one story", async () => {
    storiesMock.mockResolvedValueOnce([fixtures[0]]);
    render((await HomepageCustomerStoriesSection())!);

    expect(screen.getByText("First fixture quote.")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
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

describe("Signed-in visitors", () => {
  const SESSION_COOKIE = "sb-testproject-auth-token";

  afterEach(() => {
    document.cookie = `${SESSION_COOKIE}=; Max-Age=0; Path=/`;
  });

  it("keeps signup copy out of signed-in homepage pricing, closing and footer content", () => {
    document.cookie = `${SESSION_COOKIE}=present; Path=/`;
    render(<><HomepagePricingSection pricing={pricing} /><HomepageFinalCtaSection freeActions={30} /><LandingFooter workspaceAware /></>);
    expect(screen.getAllByRole("link", { name: "Go to your workspace" })).toHaveLength(3);
    expect(screen.getByText(/Open your workspace to start/)).toBeVisible();
    expect(screen.queryByText(/Start free with/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Log in|Start for free|Create free workspace/i })).toBeNull();
  });

  it("swap the hero and closing signup CTAs for the workspace link", () => {
    document.cookie = `${SESSION_COOKIE}=present; Path=/`;
    render(
      <>
        <HomepageHero liveDemoEnabled freeActions={pricing.freeActions} />
        <HomepageFinalCtaSection liveDemoEnabled freeActions={30} />
      </>
    );

    const workspaceLinks = screen.getAllByRole("link", { name: "Go to your workspace" });
    expect(workspaceLinks).toHaveLength(2);
    for (const link of workspaceLinks) {
      expect(link).toHaveAttribute("href", "/dashboard");
    }
    expect(screen.queryByRole("link", { name: "Create free workspace" })).toBeNull();
    // The hero keeps one primary action (the demo); the workspace link stays secondary there.
    expect(workspaceLinks[0]).toHaveClass("mk-btn-secondary");
    expect(workspaceLinks[1]).toHaveClass("mk-btn-primary");
  });

  it("keeps the hero's primary workspace link when the live demo is off", () => {
    document.cookie = `${SESSION_COOKIE}=present; Path=/`;
    render(<HomepageHero freeActions={pricing.freeActions} />);

    const link = screen.getByRole("link", { name: "Go to your workspace" });
    expect(link).toHaveAttribute("href", "/dashboard");
    expect(link).toHaveClass("mk-btn-primary");
    expect(link.querySelector("svg")).not.toBeNull();
  });

  it("shows Create free workspace to signed-out visitors", () => {
    render(<HomepageFinalCtaSection freeActions={30} />);
    expect(screen.getByRole("link", { name: "Create free workspace" })).toHaveAttribute("href", "/signup");
    expect(screen.queryByRole("link", { name: "Go to your workspace" })).toBeNull();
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
