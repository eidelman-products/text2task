// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { AiActionsMeter } from "./ai-actions-meter";

const free: AiUsageSummary = {
  plan: "free", used: 10, allowance: 30, resetAt: null, creditBalance: 0, nearestExpiry: null, actionsLeft: 20,
};
const pro: AiUsageSummary = {
  ...free, plan: "pro", used: 125, allowance: 300, resetAt: "2026-12-25T12:00:00Z", actionsLeft: 175,
};

describe("AiActionsMeter", () => {
  it.each(["compact", "expanded"] as const)(
    "leads with the total available and shows only plan consumption in the %s bar",
    (variant) => {
      const expiry = "2027-12-20T12:00:00Z";
      const { container } = render(
        <AiActionsMeter summary={{ ...free, creditBalance: 100, nearestExpiry: expiry, actionsLeft: 120 }} variant={variant} />,
      );
      const balance = screen.getByText("120 AI actions left");
      expect(container.firstElementChild?.firstElementChild).toBe(balance);
      expect(balance).toHaveAttribute("data-state", "available");
      expect(screen.getByText("10 of 30 free · lifetime")).toBeVisible();
      const purchasedDate = screen.getByText("Dec 2027");
      expect(purchasedDate).toHaveAttribute("datetime", expiry);
      expect(purchasedDate.closest("p")).toHaveTextContent("+100 purchased · expires Dec 2027");
      const progress = screen.getByRole("progressbar", { name: "10 of 30 included AI actions used" });
      expect(progress).toHaveAttribute("value", "10");
      expect(progress).toHaveAttribute("max", "30");
    },
  );

  it("shows Pro usage and renewal together, with no zero-credit row", () => {
    render(<AiActionsMeter summary={pro} />);
    expect(screen.getByText("175 AI actions left")).toBeVisible();
    const reset = screen.getByText("Dec 25");
    expect(reset).toHaveAttribute("datetime", pro.resetAt);
    expect(reset.closest("p")).toHaveTextContent("125 of 300 · Resets Dec 25");
    expect(screen.queryByText(/purchased/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View billing" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("keeps the Free upgrade link and drops the extra usage rows", () => {
    render(<AiActionsMeter summary={free} />);
    expect(screen.getByText("20 AI actions left")).toBeVisible();
    expect(screen.getByText("10 of 30 free · lifetime")).toBeVisible();
    expect(screen.queryByText(/purchased|lifetime total|included actions/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it.each([
    { summary: { ...free, used: 25, actionsLeft: 5 }, expected: "low" },
    { summary: { ...free, used: 24, actionsLeft: 6 }, expected: "available" },
    { summary: { ...pro, used: 270, actionsLeft: 30 }, expected: "low" },
    { summary: { ...pro, used: 269, actionsLeft: 31 }, expected: "available" },
    { summary: { ...pro, used: 300, creditBalance: 33, actionsLeft: 33 }, expected: "low" },
    { summary: { ...pro, used: 300, creditBalance: 34, actionsLeft: 34 }, expected: "available" },
  ])("shows $expected for $summary.actionsLeft actions left", ({ summary, expected }) => {
    render(<AiActionsMeter summary={summary} />);
    expect(screen.getByText(`${summary.actionsLeft} AI actions left`)).toHaveAttribute("data-state", expected);
    if (expected === "low") {
      expect(screen.getByRole("link", { name: "Get more actions" })).toHaveAttribute("href", "/dashboard/settings/billing");
      expect(screen.queryByRole("link", { name: "Upgrade to Pro" })).not.toBeInTheDocument();
    } else {
      expect(screen.queryByRole("link", { name: "Get more actions" })).not.toBeInTheDocument();
    }
  });

  it("shows a singular action left after the plan allowance has been used", () => {
    render(<AiActionsMeter summary={{ ...free, used: 30, creditBalance: 1, actionsLeft: 1 }} />);
    expect(screen.getByText("1 AI action left")).toHaveAttribute("data-state", "low");
    expect(screen.getByText("+1 purchased")).toBeVisible();
    expect(screen.queryByText(/expires/i)).not.toBeInTheDocument();
  });

  it("shows both Billing actions for exhausted Free accounts", () => {
    render(<AiActionsMeter summary={{ ...free, used: 30, actionsLeft: 0 }} />);
    expect(screen.getByText("No AI actions left")).toHaveAttribute("data-state", "exhausted");
    expect(screen.getByRole("link", { name: "Get more actions" })).toHaveAttribute("href", "/dashboard/settings/billing");
    expect(screen.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("offers credits to exhausted Pro accounts and keeps the progress bar within its max", () => {
    render(<AiActionsMeter summary={{ ...pro, used: 302, actionsLeft: 0 }} variant="expanded" />);
    expect(screen.getByText("No AI actions left")).toHaveAttribute("data-state", "exhausted");
    expect(screen.getByRole("link", { name: "Get more actions" })).toHaveAttribute("href", "/dashboard/settings/billing");
    expect(screen.queryByRole("link", { name: "Upgrade to Pro" })).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "300");
  });

  it("never shows a Renews line in the sidebar, only Resets", () => {
    render(<AiActionsMeter summary={{ ...pro, source: "paid", renewsAt: "2026-12-29T12:00:00Z" }} />);
    expect(screen.getByText(/Resets/)).toBeVisible();
    expect(screen.queryByText(/Renews/i)).not.toBeInTheDocument();
  });

  it("labels complimentary Pro with its reset date and no renewal", () => {
    const complimentary = { ...pro, source: "complimentary" as const, resetAt: "2027-01-01T00:00:00Z" };
    const { container } = render(<AiActionsMeter summary={complimentary} />);
    expect(container.querySelector(".tt-meter-detail")).toHaveTextContent("Pro (complimentary) · Resets Jan 1");
    expect(screen.queryByText(/Renews|Access ends/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View billing" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("shows the complimentary access end only when an expiry exists", () => {
    render(<AiActionsMeter summary={{ ...pro, source: "complimentary", accessEndsAt: "2027-03-01T00:00:00Z" }} />);
    expect(screen.getByText("Mar 1").closest("p")).toHaveTextContent("Access ends Mar 1");
  });

  it("turns the whole meter orange and offers packs when complimentary Pro runs low", () => {
    const { container } = render(
      <AiActionsMeter summary={{ ...pro, source: "complimentary", used: 292, actionsLeft: 8 }} />,
    );
    expect(container.firstElementChild).toHaveAttribute("data-state", "low");
    expect(screen.getByText("8 AI actions left")).toHaveAttribute("data-state", "low");
    expect(screen.getByRole("link", { name: "Get more actions" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("distinguishes loading from an unavailable summary without inventing usage", () => {
    const { rerender } = render(<AiActionsMeter summary={null} plan="free" loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading AI usage");
    expect(screen.getByText("Free plan")).toBeVisible();
    expect(screen.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute("href", "/dashboard/settings/billing");
    rerender(<AiActionsMeter summary={null} plan="pro" />);
    expect(screen.getByRole("status")).toHaveTextContent("Usage unavailable");
    expect(screen.getByText("Pro plan")).toBeVisible();
    expect(screen.getByRole("link", { name: "View billing" })).toHaveAttribute("href", "/dashboard/settings/billing");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
