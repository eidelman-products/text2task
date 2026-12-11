// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { SubscriptionCard, UsageCard, getPlanState, type BillingAccount } from "./plan-cards";

const free: BillingAccount = {
  plan: "free", source: "free", hasBillingPortal: false, renewsAt: null, status: null, willEnd: false,
  accessEndsAt: null, startedAt: null, lastPaymentAmount: null, lastPaymentCurrency: null,
};
const paid: BillingAccount = {
  ...free, plan: "pro", source: "paid", hasBillingPortal: true, status: "active",
  startedAt: "2026-04-30T12:00:00Z", renewsAt: "2026-12-29T12:00:00Z", lastPaymentAmount: 1290, lastPaymentCurrency: "USD",
};
const cancelling: BillingAccount = { ...paid, willEnd: true, renewsAt: null, accessEndsAt: "2027-01-10T12:00:00Z" };
const pastDue: BillingAccount = { ...paid, status: "past_due", renewsAt: null };
const complimentary: BillingAccount = { ...free, plan: "pro", source: "complimentary" };

function renderCard(account: BillingAccount | null) {
  const handlers = { onUpgrade: vi.fn(), onOpenPortal: vi.fn() };
  render(<SubscriptionCard account={account} upgrading={false} openingPortal={false} {...handlers} />);
  return handlers;
}

describe("Plan card states (13c)", () => {
  it.each([
    [free, "free"], [paid, "active"], [{ ...paid, status: "trialing" }, "active"], [cancelling, "cancelling"],
    [pastDue, "payment_failed"], [{ ...paid, status: "unpaid" }, "payment_failed"], [complimentary, "complimentary"],
    [{ ...complimentary, accessEndsAt: "2027-03-01T00:00:00Z" }, "complimentary"], [{ ...paid, source: "legacy" as const, status: null }, "pro"],
  ] as const)("derives %o as %s", (account, state) => {
    expect(getPlanState(account)).toBe(state);
  });

  it("Free: $0 and an upgrade button, no portal", async () => {
    const { onUpgrade } = renderCard(free);
    expect(screen.getByRole("heading", { name: "Free" })).toBeVisible();
    expect(screen.getByText("$0")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Upgrade to Pro · $12.90 / month" }));
    expect(onUpgrade).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /Manage subscription/ })).not.toBeInTheDocument();
  });

  it("Paid Pro: Active, Started, Next charge with the verified amount, Monthly, Manage subscription", async () => {
    const { onOpenPortal } = renderCard(paid);
    const card = screen.getByRole("region", { name: /Text2Task Pro/ });
    expect(within(card).getByText("Active")).toBeVisible();
    expect(within(card).getByText("Started").nextElementSibling).toHaveTextContent("Apr 30, 2026");
    expect(within(card).getByText("Next charge").nextElementSibling).toHaveTextContent("Dec 29, 2026 · $12.90");
    expect(within(card).getByText("Billing period").nextElementSibling).toHaveTextContent("Monthly");
    expect(card).not.toHaveTextContent(/Resets/);
    await userEvent.click(within(card).getByRole("button", { name: "Manage subscription" }));
    expect(onOpenPortal).toHaveBeenCalledOnce();
  });

  it("omits Next charge when no renewal date is known", () => {
    renderCard({ ...paid, renewsAt: null });
    expect(screen.queryByText("Next charge")).not.toBeInTheDocument();
  });

  it("Cancelling: Cancels <date> badge, keeps Pro until then, portal still available", () => {
    renderCard(cancelling);
    expect(screen.getByText("Cancels Jan 10, 2027")).toBeVisible();
    expect(screen.getByText(/You keep Pro until Jan 10, 2027\. After that your account moves to Free\./)).toBeVisible();
    expect(screen.getByRole("button", { name: "Manage subscription" })).toBeVisible();
    expect(screen.queryByText(/Next charge|Renews/)).not.toBeInTheDocument();
  });

  it("Past due: Payment failed with Update card opening the portal", async () => {
    const { onOpenPortal } = renderCard(pastDue);
    expect(screen.getByText("Payment failed")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Update card" }));
    expect(onOpenPortal).toHaveBeenCalledOnce();
  });

  it("Complimentary without expiry: no renewal, no portal, no access end", () => {
    renderCard(complimentary);
    expect(screen.getByText("Complimentary")).toBeVisible();
    expect(screen.getByText(/Pro \(complimentary\): 300 AI actions each calendar month/)).toBeVisible();
    expect(screen.queryByText(/UTC/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Access ends|Next charge|Renews|Resets/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("Complimentary with expiry: shows Access ends", () => {
    renderCard({ ...complimentary, accessEndsAt: "2027-03-01T12:00:00Z" });
    expect(screen.getByText("Access ends Mar 1, 2027.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Manage subscription/ })).not.toBeInTheDocument();
  });

  it("offers billing support instead of the portal when the portal is unavailable", () => {
    renderCard({ ...paid, source: "legacy", status: null, hasBillingPortal: false });
    expect(screen.getByRole("link", { name: "Contact billing support" })).toHaveAttribute("href", "/contact?from=dashboard");
  });
});

describe("Usage card", () => {
  const usage: AiUsageSummary = {
    plan: "pro", source: "paid", used: 6, allowance: 300, resetAt: "2026-12-29T12:00:00Z",
    creditBalance: 99, nearestExpiry: "2027-12-06T12:00:00Z", actionsLeft: 393,
  };

  it("shows actions left, plan usage, Resets and purchased credits, never Renews", () => {
    render(<UsageCard summary={usage} hasLoaded onRefresh={vi.fn()} />);
    const card = screen.getByRole("region", { name: "AI actions" });
    expect(card).toHaveTextContent("393 left");
    expect(card).toHaveTextContent("6 of 300 plan actions used");
    expect(card).toHaveTextContent("Resets Dec 29, 2026");
    expect(card).toHaveTextContent("Next expiry Dec 6, 2027");
    expect(within(card).getByText("99")).toBeVisible();
    expect(card).not.toHaveTextContent(/Renews|Next charge/);
  });

  it("shows lifetime usage on Free without a reset date", () => {
    render(<UsageCard summary={{ ...usage, plan: "free", source: "free", used: 30, allowance: 30, resetAt: null }} hasLoaded onRefresh={vi.fn()} />);
    expect(screen.getByText("30 of 30 free actions used · lifetime")).toBeVisible();
    expect(screen.queryByText(/Resets/)).not.toBeInTheDocument();
  });
});
