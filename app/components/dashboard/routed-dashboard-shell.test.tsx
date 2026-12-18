// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RoutedDashboardShell from "./routed-dashboard-shell";

beforeEach(() => {
  // The shell owns a single authenticated AI usage request.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        plan: "free", used: 12, allowance: 30, resetAt: null, creditBalance: 0, nearestExpiry: null, actionsLeft: 18,
      }),
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("RoutedDashboardShell", () => {
  it("renders the sidebar in routed mode with the correct active destination", () => {
    render(
      <RoutedDashboardShell
        email="person@example.com"
        plan="free"
        activeDestination="calendar"
        activeLabel="Calendar"
      >
        <div>page content</div>
      </RoutedDashboardShell>
    );

    // Sidebar links navigate to real /dashboard destinations, not SPA callbacks.
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute(
      "href",
      "/dashboard"
    );
    expect(screen.getByRole("link", { name: "New request" })).toHaveAttribute(
      "href",
      "/dashboard?view=extract"
    );
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute(
      "href",
      "/dashboard?view=tasks"
    );
  });

  it("renders the passed children as the page content", () => {
    render(
      <RoutedDashboardShell
        email="person@example.com"
        plan="free"
        activeDestination="calendar"
        activeLabel="Calendar"
      >
        <div>Calendar workspace content</div>
      </RoutedDashboardShell>
    );

    expect(screen.getByText("Calendar workspace content")).toBeInTheDocument();
  });

  it("passes the active label through to the mobile header", () => {
    render(
      <RoutedDashboardShell
        email="person@example.com"
        plan="free"
        activeDestination="calendar"
        activeLabel="Calendar"
      >
        <div>content</div>
      </RoutedDashboardShell>
    );

    expect(screen.getAllByText("Calendar").length).toBeGreaterThan(0);
  });

  it("puts the account actions and live usage in the sidebar", async () => {
    render(
      <RoutedDashboardShell
        email="person@example.com"
        plan="free"
        activeDestination="calendar"
        activeLabel="Calendar"
      >
        <div>content</div>
      </RoutedDashboardShell>
    );

    expect(await screen.findByText("18 AI actions left")).toBeVisible();
    expect(screen.getByText("12 of 30 free · lifetime")).toBeVisible();
    const trigger = screen.getByRole("button", { name: /Settings/i });
    await userEvent.click(trigger);
    expect(screen.getByRole("link", { name: "Account settings" })).toHaveAttribute("href", "/dashboard/settings");
    expect(screen.getByRole("link", { name: "Plan & billing" })).toHaveAttribute("href", "/dashboard/settings/billing");
    expect(screen.getByRole("link", { name: "Support & feedback" })).toHaveAttribute("href", "/dashboard/settings/support");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  });

  it("opens and closes the mobile sidebar drawer", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("matchMedia", () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));

    render(
      <RoutedDashboardShell
        email="person@example.com"
        plan="free"
        activeDestination="calendar"
        activeLabel="Calendar"
      >
        <div>content</div>
      </RoutedDashboardShell>
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "Open navigation" });
    await user.click(trigger);
    const drawer = screen.getByRole("dialog", { name: "Workspace" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(drawer).getByRole("navigation")).toHaveAccessibleName("Workspace navigation");

    await user.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
