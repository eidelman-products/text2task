"use client";

import { Button, ProgressBar } from "@/app/components/ui/primitives";
import { formatBillingDate } from "@/lib/ai/format-billing-date";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { PRO_PLAN_PRICE } from "@/lib/billing/plan-pricing";

/** The verified subscription snapshot from /api/billing/subscription. */
export type BillingAccount = {
  plan: "free" | "pro";
  hasBillingPortal: boolean;
  renewsAt: string | null;
  source: "free" | "paid" | "complimentary" | "legacy";
  status: string | null;
  willEnd: boolean;
  accessEndsAt: string | null;
  startedAt: string | null;
  lastPaymentAmount: number | null;
  lastPaymentCurrency: string | null;
};

export type PlanState = "loading" | "free" | "complimentary" | "active" | "cancelling" | "payment_failed" | "pro";

export function getPlanState(account: BillingAccount | null): PlanState {
  if (!account) return "loading";
  if (account.source === "complimentary") return "complimentary";
  if (account.plan === "free") return "free";
  if (account.willEnd) return "cancelling";
  if (!account.status) return "pro";
  return ["active", "paid", "trialing"].includes(account.status) ? "active" : "payment_failed";
}

const PRO_LIST_PRICE = PRO_PLAN_PRICE;

function formatMoney(amount: number | null, currency: string | null) {
  if (amount === null || !currency) return null;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount / 100);
  } catch {
    return null;
  }
}

function Badge({ tone, children }: { tone: "success" | "warning" | "danger" | "ai"; children: string }) {
  return <span className="tt-plan-badge" data-tone={tone}>{children}</span>;
}

export function SubscriptionCard({ account, onUpgrade, upgrading, onOpenPortal, openingPortal }: {
  account: BillingAccount | null;
  onUpgrade: () => void;
  upgrading: boolean;
  onOpenPortal: () => void;
  openingPortal: boolean;
}) {
  const state = getPlanState(account);
  if (!account || state === "loading") {
    return <section className="tt-settings-card" aria-label="Your plan">
      <div className="tt-settings-card-body"><p role="status" className="tt-settings-text">Loading your plan…</p></div>
    </section>;
  }

  if (state === "free") {
    return <section className="tt-settings-card" data-state="free" aria-labelledby="settings-plan">
      <div className="tt-settings-card-body">
        <div className="tt-plan-head">
          <div className="tt-plan-title"><h2 id="settings-plan" className="tt-heading">Free</h2></div>
          <span className="tt-plan-price">$0</span>
        </div>
        <p className="tt-settings-text">30 AI actions for the life of your account. Pro includes 300 every billing period, plus CSV export.</p>
        <div><Button onClick={onUpgrade} loading={upgrading}>Upgrade to Pro · {PRO_LIST_PRICE} / month</Button></div>
      </div>
    </section>;
  }

  if (state === "complimentary") {
    return <section className="tt-settings-card" data-state="complimentary" aria-labelledby="settings-plan">
      <div className="tt-settings-card-body">
        <div className="tt-plan-title"><h2 id="settings-plan" className="tt-heading">Text2Task Pro</h2><Badge tone="ai">Complimentary</Badge></div>
        <p className="tt-settings-text">Pro (complimentary): 300 AI actions each calendar month, plus CSV export. No payment needed.</p>
        {account.accessEndsAt && <p className="tt-settings-text">Access ends {formatBillingDate(account.accessEndsAt)}.</p>}
      </div>
    </section>;
  }

  const portal = account.hasBillingPortal;
  const support = <a href="/contact?from=dashboard" className="tt-settings-link tt-focus">Contact billing support</a>;
  const amount = formatMoney(account.lastPaymentAmount, account.lastPaymentCurrency);

  if (state === "cancelling") {
    const ends = account.accessEndsAt ? formatBillingDate(account.accessEndsAt) : null;
    return <section className="tt-settings-card" data-state="cancelling" aria-labelledby="settings-plan">
      <div className="tt-settings-card-body">
        <div className="tt-plan-title"><h2 id="settings-plan" className="tt-heading">Text2Task Pro</h2>
          <Badge tone="warning">{ends ? `Cancels ${ends}` : "Cancels at period end"}</Badge></div>
        <p className="tt-settings-text">{ends ? `You keep Pro until ${ends}.` : "You keep Pro until the end of this billing period."} After that your account moves to Free. Your projects stay.</p>
        <div>{portal
          ? <Button variant="secondary" onClick={onOpenPortal} loading={openingPortal}>Manage subscription</Button>
          : support}</div>
      </div>
    </section>;
  }

  if (state === "payment_failed") {
    return <section className="tt-settings-card" data-state="payment_failed" aria-labelledby="settings-plan">
      <div className="tt-settings-card-body">
        <div className="tt-plan-title"><h2 id="settings-plan" className="tt-heading">Text2Task Pro</h2><Badge tone="danger">Payment failed</Badge></div>
        <p className="tt-settings-text">We couldn&apos;t charge your card. Update it to keep Pro.</p>
        <div>{portal
          ? <Button onClick={onOpenPortal} loading={openingPortal}>Update card</Button>
          : support}</div>
      </div>
    </section>;
  }

  const active = state === "active";
  return <section className="tt-settings-card" data-state={state} aria-labelledby="settings-plan">
    <div className="tt-settings-card-body">
      <div className="tt-plan-head">
        <div className="tt-settings-field">
          <div className="tt-plan-title">
            <h2 id="settings-plan" className="tt-heading">Text2Task Pro</h2>
            {active && <Badge tone="success">{account.status === "trialing" ? "Trial" : "Active"}</Badge>}
          </div>
          <p className="tt-settings-text">300 AI actions every billing period, plus CSV export.</p>
        </div>
        {active && amount && <span className="tt-plan-price">{amount}<small> / month</small></span>}
      </div>
    </div>
    {active && <dl className="tt-plan-facts">
      {account.startedAt && <div><dt>Started</dt><dd>{formatBillingDate(account.startedAt)}</dd></div>}
      {account.renewsAt && <div><dt>Next charge</dt><dd>{formatBillingDate(account.renewsAt)}{amount && ` · ${amount}`}</dd></div>}
      <div><dt>Billing period</dt><dd>Monthly</dd></div>
    </dl>}
    <div className="tt-settings-card-foot">
      {portal ? <>
        <p className="tt-settings-muted tt-plan-portal-note">Cancel, update your card or download invoices in the secure portal of Creem, our payment provider.</p>
        <Button variant="secondary" onClick={onOpenPortal} loading={openingPortal}>Manage subscription</Button>
      </> : support}
    </div>
  </section>;
}

export function UsageCard({ summary, hasLoaded, onRefresh }: {
  summary: AiUsageSummary | null;
  hasLoaded: boolean;
  onRefresh: () => void;
}) {
  return <section className="tt-settings-card" aria-labelledby="settings-usage">
    <div className="tt-settings-card-body">
      <h2 id="settings-usage" className="tt-heading">AI actions</h2>
      {summary ? <div className="tt-usage-grid">
        <div>
          <span className="tt-usage-big">{summary.actionsLeft} <small>left</small></span>
          <ProgressBar value={summary.used} max={summary.allowance} label="Plan actions used" showValue={false} />
          <p className="tt-settings-text">
            {summary.plan === "free"
              ? `${summary.used} of ${summary.allowance} free actions used · lifetime`
              : `${summary.used} of ${summary.allowance} plan actions used`}
          </p>
          {summary.plan === "pro" && summary.resetAt && <p className="tt-settings-muted">Resets {formatBillingDate(summary.resetAt)}</p>}
        </div>
        <div aria-live="polite">
          <span className="tt-settings-muted">Purchased actions</span>
          <span className="tt-usage-credits">{summary.creditBalance}</span>
          <p className="tt-settings-text">{summary.nearestExpiry
            ? `Next expiry ${formatBillingDate(summary.nearestExpiry)}`
            : "Used after your plan's actions. Valid 12 months."}</p>
        </div>
      </div> : hasLoaded
        ? <div><Button variant="text" onClick={onRefresh}>Refresh AI usage</Button></div>
        : <p role="status" className="tt-settings-text">Loading AI usage…</p>}
    </div>
  </section>;
}
