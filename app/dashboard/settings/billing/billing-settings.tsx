"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card } from "@/app/components/ui/primitives";
import CreditPackButtons from "@/app/components/credit-pack-buttons";
import { CheckoutPaymentStatus, notifyPaymentChanged } from "@/app/components/dashboard/checkout-payment-status";
import { trackBeginCheckout } from "@/lib/analytics/events";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import { SubscriptionCard, UsageCard, type BillingAccount } from "./plan-cards";

type BillingRecoveryNotice = {
  message: string;
  kind: "error" | "status";
};

function getBillingRecoveryNotice(params: Pick<URLSearchParams, "get">): BillingRecoveryNotice | null {
  switch (params.get("checkout_error")) {
    case "checkout_unavailable":
      return { message: "We couldn’t open checkout automatically. You can try again.", kind: "error" };
    case "intent_expired":
      return { message: "Your Pro checkout request expired. Start the upgrade again to continue.", kind: "error" };
    default:
      return null;
  }
}

export function BillingSettings() {
  const router = useRouter();
  const params = useSearchParams();
  const recoveryNotice = getBillingRecoveryNotice(params);
  const [account, setAccount] = useState<BillingAccount | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [isPortalLoading, setIsPortalLoading] = useState(false);
  const [actionError, setActionError] = useState("");
  const usage = useAiUsageSummary();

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
  }, [router, retryCount]);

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

  return (
    <>
      {recoveryNotice && <p className="tt-settings-notice" role={recoveryNotice.kind === "status" ? "status" : "alert"}>{recoveryNotice.message}</p>}
      {actionError && <p className="tt-settings-notice" role="alert">{actionError}</p>}
      <CheckoutPaymentStatus />
      {!account && !isLoading ? (
        <Card className="tt-settings-card-body">
          <p role="alert" className="tt-settings-notice">Could not load your plan.</p>
          <Button variant="secondary" onClick={() => {
            setIsLoading(true);
            setRetryCount(count => count + 1);
          }}>Try again</Button>
        </Card>
      ) : <SubscriptionCard account={isLoading ? null : account} onUpgrade={startCheckout} upgrading={isCheckoutLoading}
        onOpenPortal={openBillingPortal} openingPortal={isPortalLoading} />}
      <UsageCard summary={usage.summary} hasLoaded={usage.hasLoaded} onRefresh={() => void usage.refresh()} />
      {account && <section className="tt-packs" aria-labelledby="settings-packs">
        <div className="tt-packs-head">
          <h2 id="settings-packs" className="tt-heading tt-settings-section-title">Buy more actions</h2>
          <p className="tt-settings-muted">Failed AI actions are always free.</p>
        </div>
        <CreditPackButtons bestValue cards />
        <p className="tt-settings-muted">Packs last 12 months and are used after your plan&apos;s actions.</p>
      </section>}
    </>
  );
}
