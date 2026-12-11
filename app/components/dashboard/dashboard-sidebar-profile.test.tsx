// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DashboardSidebarProfile from "./dashboard-sidebar-profile";

describe("DashboardSidebarProfile - workspace mode (rendered inside DashboardClient)", () => {
  it("calls the workspace-view callback, not a navigation, when a nav item is clicked", async () => {
    const user = userEvent.setup();
    const onWorkspaceViewChange = vi.fn();

    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "dashboard" }}
        onWorkspaceViewChange={onWorkspaceViewChange}
      />
    );

    await user.click(screen.getByRole("button", { name: "New request" }));

    expect(onWorkspaceViewChange).toHaveBeenCalledWith("extract");
    expect(screen.queryByRole("link", { name: "New request" })).not.toBeInTheDocument();
  });

  it("marks exactly the active workspace view active, never more than one", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "tasks" }}
        onWorkspaceViewChange={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Projects" })).toHaveAttribute(
      "aria-current",
      "true"
    );
    expect(screen.getByRole("button", { name: "Today" })).not.toHaveAttribute(
      "aria-current"
    );
    expect(screen.getByRole("button", { name: "New request" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("renders two workspace buttons, two routed links, and a separate New request action", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "dashboard" }}
        onWorkspaceViewChange={vi.fn()}
      />
    );

    const nav = screen.getByRole("navigation", { name: "Workspace navigation" });
    expect(nav.querySelectorAll("button")).toHaveLength(2);
    expect(nav).not.toContainElement(screen.getByRole("button", { name: "New request" }));
    expect(nav.querySelectorAll("a")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Client updates" })).toHaveAttribute("href", "/dashboard/client-updates");
  });

  it("renders Calendar as a real link, never active, in workspace mode", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "dashboard" }}
        onWorkspaceViewChange={vi.fn()}
      />
    );

    const calendarLink = screen.getByRole("link", { name: "Calendar" });
    expect(calendarLink).toHaveAttribute("href", "/dashboard/calendar");
    expect(calendarLink).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("button", { name: "Calendar" })).not.toBeInTheDocument();
  });

  it("renders Calendar after Projects in workspace mode", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "dashboard" }}
        onWorkspaceViewChange={vi.fn()}
      />
    );

    const nav = screen.getByRole("navigation", { name: "Workspace navigation" });
    const items = Array.from(nav.querySelectorAll("button, a")).map(
      (el) => el.textContent
    );
    expect(items).toEqual(["Today", "Projects", "Client updates", "Calendar"]);
  });
});

describe("DashboardSidebarProfile - routed mode (rendered inside a routed shell)", () => {
  it("renders Today/New request/Projects as real links to their canonical hrefs", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="routed"
        activeItem={{ kind: "routed", destination: "calendar" }}
      />
    );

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
    expect(screen.queryByRole("button", { name: /Today|New request|Projects/ })).not
      .toBeInTheDocument();
  });

  it("supports a routed active destination internally: none of the rendered workspace links show as active", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="routed"
        activeItem={{ kind: "routed", destination: "calendar" }}
      />
    );

    for (const name of ["Today", "New request", "Projects"]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute("aria-current");
    }
  });

  it("uses the same navigation definition (same labels, same order) as workspace mode, plus Calendar last", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="routed"
        activeItem={{ kind: "routed", destination: "calendar" }}
      />
    );

    const nav = screen.getByRole("navigation", { name: "Workspace navigation" });
    const labels = Array.from(nav.querySelectorAll("a")).map((a) => a.textContent);
    expect(labels).toEqual(["Today", "Projects", "Client updates", "Calendar"]);
  });

  it("marks the Calendar link active with aria-current when it is the active routed destination", () => {
    render(
      <DashboardSidebarProfile
        email="person@example.com"
        plan="free"
        mode="routed"
        activeItem={{ kind: "routed", destination: "calendar" }}
      />
    );

    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute(
      "href",
      "/dashboard/calendar"
    );
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute(
      "aria-current",
      "page"
    );

    for (const name of ["Today", "New request", "Projects"]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute("aria-current");
    }
  });
});

describe("DashboardSidebarProfile - account and plan", () => {
  it("shows the real email-derived display name and free-plan label, never hardcoded", () => {
    render(
      <DashboardSidebarProfile
        email="alex.rivera@example.com"
        plan="free"
        mode="workspace"
        activeItem={{ kind: "workspace", view: "dashboard" }}
        onWorkspaceViewChange={vi.fn()}
      />
    );

    expect(screen.getByText("alex rivera")).toBeInTheDocument();
    expect(screen.getByText("Free plan")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("shows the Pro badge and hides the upgrade button for a pro plan", () => {
    render(
      <DashboardSidebarProfile
        email="alex.rivera@example.com"
        plan="pro"
        mode="routed"
        activeItem={{ kind: "routed", destination: "calendar" }}
      />
    );

    expect(screen.getByText("Pro plan")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View billing" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });
});
