"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import CreditPackButtons from "@/app/components/credit-pack-buttons";
import { Button, Card, ProgressBar } from "@/app/components/ui/primitives";
import "./billing.css";
import { CheckoutPaymentStatus, notifyPaymentChanged } from "@/app/components/dashboard/checkout-payment-status";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import { formatBillingDate } from "@/lib/ai/format-billing-date";
import RoutedDashboardShell from "@/app/components/dashboard/routed-dashboard-shell";
import { trackBeginCheckout } from "@/lib/analytics/events";

type AccountInfo = {
  email: string;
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

type BillingRecoveryNotice = {
  message: string;
  kind: "error" | "status";
};

function getBillingRecoveryNotice(params: Pick<URLSearchParams, "get">): BillingRecoveryNotice | null {

  switch (params.get("checkout_error")) {
    case "checkout_unavailable":
      return {
        message: "We couldn’t open checkout automatically. You can try again.",
        kind: "error",
      };
    case "intent_expired":
      return {
        message:
          "Your Pro checkout request expired. Start the upgrade again to continue.",
        kind: "error",
      };
    default:
      break;
  }

  return null;
}

export default function BillingPage() {
  return <Suspense><BillingContent /></Suspense>;
}

function BillingContent() {
  const router = useRouter();
  const params = useSearchParams();
  const recoveryNotice = getBillingRecoveryNotice(params);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [isPortalLoading, setIsPortalLoading] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    async function loadAccount() {
      try {
        const res = await fetch("/api/billing/subscription", {
          method: "GET",
          cache: "no-store",
        });

        if (res.status === 401) {
          router.replace("/login");
          return;
        }

        const data = await res.json();

        if (res.ok) {
          setAccount({
            email: data.email,
            plan: data.plan === "pro" ? "pro" : "free",
            hasBillingPortal: Boolean(data.has_billing_portal),
            renewsAt: typeof data.renews_at === "string" ? data.renews_at : null,
            willEnd: Boolean(data.will_end),
            source: data.source,
            status: data.subscription_status,
            accessEndsAt: data.access_ends_at,
            startedAt: data.started_at,
            lastPaymentAmount: data.last_payment_amount,
            lastPaymentCurrency: data.last_payment_currency,
          });
        }
      } catch (error) {
        console.error(error);
      } finally {
        setIsLoading(false);
      }
    }

    void loadAccount();
    window.addEventListener("tt:payment-changed", loadAccount);
    return () => window.removeEventListener("tt:payment-changed", loadAccount);
  }, [router]);

  async function startCheckout() {
    if (isCheckoutLoading) return;

    try {
      setIsCheckoutLoading(true);
      setActionError("");

      const res = await fetch("/api/creem/checkout", {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        if (data?.error === "already_pro") {
          notifyPaymentChanged();
          setIsCheckoutLoading(false);
          return;
        }
        if (data?.error === "checkout_in_progress") {
          window.dispatchEvent(new Event("tt:check-pro-payment"));
          setIsCheckoutLoading(false);
          return;
        }
        throw new Error("Failed to start checkout");
      }

      if (data?.url) {
        trackBeginCheckout();
        window.location.href = data.url;
        return;
      }

      throw new Error("Checkout URL missing");
    } catch (error) {
      console.error(error);
      setActionError("Could not open checkout. Please try again.");
      setIsCheckoutLoading(false);
    }
  }

  async function openBillingPortal() {
    if (isPortalLoading) return;

    try {
      setIsPortalLoading(true);
      setActionError("");

      const res = await fetch("/api/billing/portal", {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || "Failed to open billing portal");
      }

      if (data?.url) {
        window.location.assign(data.url);
        setIsPortalLoading(false);
        return;
      }

      throw new Error("Billing portal URL missing");
    } catch (error) {
      console.error(error);
      setActionError("Could not open billing portal. Please contact support.");
      setIsPortalLoading(false);
    }
  }

  const isPro = account?.plan === "pro";
  const complimentary = account?.source === "complimentary";
  const hasBillingPortal = Boolean(account?.hasBillingPortal);

  return (
    <RoutedDashboardShell email={account?.email} plan={account?.plan} activeDestination="billing" activeLabel="Billing">
      <section className="tt-billing" aria-label="Billing">
        <header><h1 className="tt-heading tt-page-heading">Billing</h1><p>Manage your plan and AI actions.</p></header>
        {recoveryNotice && <p className="tt-billing-notice" role={recoveryNotice.kind === "status" ? "status" : "alert"}>{recoveryNotice.message}</p>}
        {actionError && <p className="tt-billing-notice" role="alert">{actionError}</p>}
        <CheckoutPaymentStatus />
        <BillingUsage account={account} planAction={
          isLoading || complimentary ? null : hasBillingPortal ? (
            <Button variant="secondary" onClick={openBillingPortal} loading={isPortalLoading}>Manage subscription</Button>
          ) : isPro ? <a href="/contact?from=dashboard" className="tt-billing-support tt-focus">Contact billing support</a> : account ? (
            <Button onClick={startCheckout} loading={isCheckoutLoading}>Upgrade to Pro</Button>
          ) : null
        } />
      </section>
    </RoutedDashboardShell>
  );
}

function BillingUsage({ account, planAction }: { account: AccountInfo | null; planAction: ReactNode }) {
  const { summary, refresh, hasLoaded } = useAiUsageSummary();
  const plan = account?.plan ?? summary?.plan;
  const complimentary = (account?.source ?? summary?.source) === "complimentary";
  const payment = account?.lastPaymentCurrency && account.lastPaymentAmount != null
    ? new Intl.NumberFormat(undefined, { style: "currency", currency: account.lastPaymentCurrency,
      currencyDisplay: "code" }).format(account.lastPaymentAmount / 100)
    : null;
  return <>
    <div className="tt-billing-overview">
      <Card className="tt-billing-panel">
        <div className="tt-billing-plan-title">
          <h2 className="tt-heading">{complimentary ? "Pro (complimentary)" : plan === "pro" ? "Text2Task Pro" : plan === "free" ? "Text2Task Free" : "Your plan"}</h2>
          {plan === "free" && <strong>$0</strong>}
        </div>
        <p>{complimentary ? "300 AI actions per UTC calendar month, plus CSV export." : plan === "pro" ? "300 AI actions per quota period, plus CSV export." :
          plan === "free" ? "30 lifetime AI actions. Pro includes 300 per billing period and CSV export." : "Loading plan details."}</p>
        {summary ? <div>
          <strong className="tt-billing-balance">{summary.actionsLeft} AI actions left</strong>
          <ProgressBar value={summary.used} max={summary.allowance} label="Included AI actions used" showValue={false} />
          <p>{summary.used} of {summary.allowance} included actions used{plan === "free" ? " · lifetime" : ""}</p>
        </div> : hasLoaded
          ? <Button variant="text" onClick={() => void refresh()}>Refresh AI usage</Button>
          : <p role="status">Loading AI usage…</p>}
        {account?.status && <p>{account.willEnd
          ? account.accessEndsAt ? "Cancels on " + formatBillingDate(account.accessEndsAt) : "Scheduled to cancel"
          : ["active", "paid"].includes(account.status) ? "Active"
          : account.status === "trialing" ? "Trialing" : "Payment past due"}</p>}
        {account?.startedAt && <p>Started {formatBillingDate(account.startedAt)}</p>}
        {account?.renewsAt && <p>Renews {formatBillingDate(account.renewsAt)}</p>}
        {complimentary && account?.accessEndsAt && <p>Access ends {formatBillingDate(account.accessEndsAt)}</p>}
        {summary?.resetAt && <p>Resets {formatBillingDate(summary.resetAt)}</p>}
        {payment && <p>Last payment {payment}</p>}
        {planAction && <div>{planAction}</div>}
      </Card>
      <Card className="tt-billing-panel">
        <h2 className="tt-heading">Purchased credits</h2>
        {summary ? <div aria-live="polite">
          <strong className="tt-billing-balance">{summary.creditBalance} {summary.creditBalance === 1 ? "action" : "actions"}</strong>
          <p>{summary.nearestExpiry ? `Next expiry ${formatBillingDate(summary.nearestExpiry)}` : "No upcoming expiration"}</p>
        </div> : <p>{hasLoaded ? "Credit balance unavailable" : "Loading credit balance…"}</p>}
      </Card>
    </div>
    {account && !complimentary && <div className="tt-billing-panel">
      <h2 className="tt-heading">Buy more AI actions</h2>
      <p>Credit packs are available on both plans. They last 12 months and are used after your plan allowance. Failed AI actions are free.</p>
      <CreditPackButtons bestValue cards />
    </div>}
  </>;
}
