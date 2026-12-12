// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getMarketingPricing } from "@/lib/billing/marketing-pricing.server";
import sitemap from "../sitemap";
import { absoluteUrl } from "../lib/site-config";
import PricingPage, {
  getBillingFaqs,
  metadata,
  pricingBreadcrumbJsonLd,
  pricingStructuredData,
} from "./page";

const pricing = getMarketingPricing();

describe("/pricing", () => {
  it("is a real page with its own canonical metadata, not a redirect", () => {
    expect(metadata.alternates?.canonical).toBe("/pricing");
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.openGraph).toMatchObject({ url: absoluteUrl("/pricing") });
    expect(typeof metadata.title).toBe("string");
    expect(String(metadata.description)).toMatch(/pricing/i);
  });

  it("is listed in the sitemap", () => {
    expect(sitemap().map((entry) => entry.url)).toContain(absoluteUrl("/pricing"));
  });

  it("emits WebPage and breadcrumb structured data without offers or ratings", () => {
    const serialized = JSON.stringify([pricingStructuredData, pricingBreadcrumbJsonLd]);

    expect(pricingStructuredData["@graph"][0]["@type"]).toBe("WebPage");
    expect(pricingStructuredData["@graph"][0].url).toBe(absoluteUrl("/pricing"));
    expect(pricingBreadcrumbJsonLd.itemListElement.map((item) => item.name)).toEqual([
      "Home",
      "Pricing",
    ]);
    for (const forbidden of ["aggregateRating", '"offers"', '"review"']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("renders Free and Pro from the pricing config", () => {
    render(<PricingPage />);

    const free = screen.getByRole("article", { name: "Free" });
    expect(within(free).getByText("$0")).toBeInTheDocument();
    expect(within(free).getByText(`${pricing.freeActions} AI actions`)).toBeInTheDocument();
    expect(within(free).getByRole("link", { name: "Create free workspace" })).toHaveAttribute(
      "href",
      "/signup"
    );

    const pro = screen.getByRole("article", { name: "Pro" });
    expect(within(pro).getByText(pricing.proPrice, { exact: false })).toBeInTheDocument();
    expect(within(pro).getByText(`${pricing.proActions} AI actions`)).toBeInTheDocument();
    expect(within(pro).getByText("CSV export")).toBeInTheDocument();
    expect(within(pro).getByRole("link", { name: "Start Pro" })).toHaveAttribute(
      "href",
      "/api/billing/start-pro"
    );
  });

  it("lists every action pack, with one best value", () => {
    const { container } = render(<PricingPage />);
    const packs = container.querySelectorAll(".mk-pack");

    expect(packs).toHaveLength(pricing.packs.length);
    pricing.packs.forEach((pack, index) => {
      expect(packs[index].textContent).toContain(`${pack.actions} actions`);
      expect(packs[index].textContent).toContain(pack.price);
    });
    expect(screen.getAllByText("Best value")).toHaveLength(1);
  });

  it("explains what counts as an AI action", () => {
    render(<PricingPage />);
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);

    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual([
      "1",
      "1",
      "1",
      "Free",
      "Free",
    ]);
  });

  it("explains how to cancel through Settings and the Creem portal", () => {
    const [cancel] = getBillingFaqs(pricing);

    expect(cancel.question).toBe("How do I cancel?");
    expect(cancel.answer).toContain("Settings › Plan & billing");
    expect(cancel.answer).toContain("Manage subscription");
    expect(cancel.answer).toContain("Creem portal");
    expect(cancel.answer).toMatch(/keep Pro until the end of the period you have paid for/);

    render(<PricingPage />);
    expect(screen.getByText("How do I cancel?").closest("details")).toHaveAttribute("open");
  });

  it("gives every billing question an answer", () => {
    for (const item of getBillingFaqs(pricing)) {
      expect(item.answer.length).toBeGreaterThan(40);
    }
  });

  it("marks Pricing as the current page in the header", () => {
    render(<PricingPage />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });

    expect(within(nav).getByRole("link", { name: "Pricing" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Pay for what the AI does. Nothing else."
    );
  });
});
