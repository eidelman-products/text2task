// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const usePathnameMock = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => usePathnameMock(),
}));

const { CookieConsentBanner } = await import("./cookie-consent-banner");

/*
  Real browser defect #4 turn -- analytics finding regression: proves the
  cookie-consent banner no longer renders on /share/** (the public,
  no-login Client Share surface), reusing the exact same
  shouldSkipAnalyticsPath exclusion every actual analytics component
  already used -- confirming the banner-only symptom observed in the
  real browser PIN test is fully closed, without touching consent
  behavior anywhere else on the site.
*/

beforeEach(() => {
  window.localStorage.clear();
  document.cookie = "text2task:analytics_consent=; Max-Age=0; Path=/";
  document.cookie = "t2t_analytics_consent=; Max-Age=0; Path=/";
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("CookieConsentBanner - /share/** exclusion (real browser defect #4)", () => {
  it("does not render on the public share page (/share/<publicId>)", () => {
    usePathnameMock.mockReturnValue("/share/abcdefgh12345678ijklmnop");
    render(<CookieConsentBanner />);
    expect(screen.queryByText(/analytics cookies/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /cookie notice/i })).not.toBeInTheDocument();
  });

  it("does not render on the bare /share path", () => {
    usePathnameMock.mockReturnValue("/share");
    render(<CookieConsentBanner />);
    expect(screen.queryByText(/analytics cookies/i)).not.toBeInTheDocument();
  });

  it("does not render on the homepage-demo review path (existing exclusion preserved)", () => {
    usePathnameMock.mockReturnValue("/homepage-demo/review");
    render(<CookieConsentBanner />);
    expect(screen.queryByText(/analytics cookies/i)).not.toBeInTheDocument();
  });

  it("does not render on /admin (existing exclusion preserved)", () => {
    usePathnameMock.mockReturnValue("/admin/analytics");
    render(<CookieConsentBanner />);
    expect(screen.queryByText(/analytics cookies/i)).not.toBeInTheDocument();
  });

  it("still renders normally on an ordinary dashboard/marketing path when no consent choice has been made", () => {
    usePathnameMock.mockReturnValue("/dashboard");
    render(<CookieConsentBanner />);
    expect(screen.getByText(/analytics cookies/i)).toBeInTheDocument();
  });

  it("does not render a path that merely contains 'share' as a substring, only the exact prefix", () => {
    usePathnameMock.mockReturnValue("/shareholder-info");
    render(<CookieConsentBanner />);
    expect(screen.getByText(/analytics cookies/i)).toBeInTheDocument();
  });
});

/*
  The consent module keeps an in-memory choice, so each design test loads a
  fresh copy of the banner and the consent module.
*/
async function loadFreshBanner() {
  vi.resetModules();
  const banner = await import("./cookie-consent-banner");
  const consent = await import("@/lib/analytics/analytics-consent");
  return { ...banner, ...consent };
}

describe("CookieConsentBanner - design (S02)", () => {
  it("shows Reject and Accept with the same size and the same non-primary style", async () => {
    const { CookieConsentBanner: FreshBanner } = await loadFreshBanner();
    usePathnameMock.mockReturnValue("/login");
    render(<FreshBanner />);
    const region = screen.getByRole("region", { name: /cookie notice/i });
    const reject = within(region).getByRole("button", { name: "Reject" });
    const accept = within(region).getByRole("button", { name: "Accept" });

    for (const button of [reject, accept]) {
      expect(button).toHaveAttribute("type", "button");
      expect(button).toHaveAttribute("data-variant", "secondary");
      expect(button).toHaveAttribute("data-size", "lg");
    }
    expect(reject.className).toBe(accept.className);
    expect(within(region).getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  it("reserves page space while it shows and releases it after a choice", async () => {
    const { CookieConsentBanner: FreshBanner, CONSENT_SPACE_PROPERTY } = await loadFreshBanner();
    usePathnameMock.mockReturnValue("/login");
    const user = userEvent.setup();
    render(<FreshBanner />);
    expect(document.documentElement.style.getPropertyValue(CONSENT_SPACE_PROPERTY)).toMatch(/^\d+px$/);

    await user.click(screen.getByRole("button", { name: "Reject" }));

    expect(screen.queryByRole("region", { name: /cookie notice/i })).not.toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue(CONSENT_SPACE_PROPERTY)).toBe("");
  });

  it("records the visitor's choice through the existing consent writer", async () => {
    const { CookieConsentBanner: FreshBanner, readAnalyticsConsentChoice } = await loadFreshBanner();
    usePathnameMock.mockReturnValue("/login");
    const user = userEvent.setup();
    render(<FreshBanner />);

    await user.click(screen.getByRole("button", { name: "Accept" }));

    expect(readAnalyticsConsentChoice()).toBe("accepted");
  });
});
