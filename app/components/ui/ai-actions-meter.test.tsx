// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { AiActionsMeter } from "./ai-actions-meter";

const free: AiUsageSummary = {
  plan: "free", used: 12, allowance: 30, resetAt: null, creditBalance: 0, nearestExpiry: null, actionsLeft: 18,
};
const pro: AiUsageSummary = {
  ...free, plan: "pro", used: 145, allowance: 300, resetAt: "2026-12-25T12:00:00Z", actionsLeft: 155,
};

describe("AiActionsMeter", () => {
  it("shows Free lifetime usage and links to Billing", () => {
    render(<AiActionsMeter summary={free} />);
    expect(screen.getByText("Free plan")).toBeVisible();
    expect(screen.getByText("12 / 30")).toBeVisible();
    expect(screen.getByText("Lifetime total")).toBeVisible();
    expect(screen.getByText("0")).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "12 of 30 included AI actions used" })).toHaveAttribute("value", "12");
    expect(screen.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute("href", "/dashboard/billing");
  });

  it("shows Pro renewal and included usage in the expanded layout", () => {
    render(<AiActionsMeter summary={pro} variant="expanded" />);
    expect(screen.getByText("Pro plan")).toBeVisible();
    expect(screen.getByText("145 of 300 included actions used")).toBeVisible();
    expect(screen.getByText("Renews").nextElementSibling?.querySelector("time")).toHaveAttribute("datetime", pro.resetAt);
    expect(screen.getByRole("link", { name: "View billing" })).toHaveAttribute("href", "/dashboard/billing");
  });

  it("keeps purchased actions and nearest expiry visible after the included quota is used", () => {
    const nearestExpiry = "2027-01-20T12:00:00Z";
    render(<AiActionsMeter summary={{ ...free, used: 30, creditBalance: 8, nearestExpiry, actionsLeft: 8 }} />);
    expect(screen.getByText("Purchased actions").nextElementSibling).toHaveTextContent("8");
    expect(screen.getByText("Next expiry").nextElementSibling?.querySelector("time")).toHaveAttribute("datetime", nearestExpiry);
    expect(screen.queryByText("No AI actions left")).not.toBeInTheDocument();
  });

  it("shows exhaustion only when the summary has no remaining actions", () => {
    render(<AiActionsMeter summary={{ ...pro, used: 302, actionsLeft: 0 }} />);
    expect(screen.getByText("No AI actions left")).toBeVisible();
    expect(screen.getByText("302 / 300")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "300");
  });

  it("distinguishes loading from an unavailable summary without inventing usage", () => {
    const { rerender } = render(<AiActionsMeter summary={null} plan="pro" loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading AI usage");
    rerender(<AiActionsMeter summary={null} plan="pro" />);
    expect(screen.getByRole("status")).toHaveTextContent("Usage unavailable");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
