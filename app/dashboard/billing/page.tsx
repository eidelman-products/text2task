"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import CreditPackButtons, { CREDIT_CHECKOUT_BALANCE } from "@/app/components/credit-pack-buttons";
import { showToast } from "@/app/components/ui/toast";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import { formatBillingDate } from "@/lib/ai/format-billing-date";
import RoutedDashboardShell from "@/app/components/dashboard/routed-dashboard-shell";
import { trackBeginCheckout } from "@/lib/analytics/events";

type AccountInfo = {
  email: string;
  plan: "free" | "pro";
  hasBillingPortal: boolean;
};

type BillingRecoveryNotice = {
  message: string;
  kind: "error" | "status";
};

function getBillingRecoveryNotice(params: Pick<URLSearchParams, "get">): BillingRecoveryNotice | null {

  if (params.get("credits") === "success") {
    return { kind: "status", message: "Checkout complete. Your balance updates as soon as payment is confirmed." };
  }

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

  if (params.get("checkout_status") === "pending") {
    return {
      message: "Checkout is already being prepared. Wait a moment, then try again.",
      kind: "status",
    };
  }

  return null;
}

export default function BillingPage() {
  return <Suspense><BillingContent /></Suspense>;
}

function BillingContent() {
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
          window.location.href = "/login";
          return;
        }

        const data = await res.json();

        if (res.ok) {
          setAccount({
            email: data.email,
            plan: data.plan === "pro" ? "pro" : "free",
            hasBillingPortal: Boolean(data.has_billing_portal),
          });
        }
      } catch (error) {
        console.error(error);
      } finally {
        setIsLoading(false);
      }
    }

    void loadAccount();
  }, []);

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
        throw new Error(data?.error || "Failed to start checkout");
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
        window.open(data.url, "_blank", "noopener,noreferrer");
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
  const hasBillingPortal = Boolean(account?.hasBillingPortal);

  return (
    <RoutedDashboardShell email={account?.email} plan={account?.plan} activeDestination="billing" activeLabel="Billing">
      <section className="tt-billing-card" style={styles.card}>
        <div style={styles.topRow}>
          <a href="/dashboard" style={styles.backLink}>
            ← Back to workspace
          </a>

          <div
            style={{
              ...styles.planBadge,
              ...(isPro ? styles.proBadge : styles.freeBadge),
            }}
          >
            {isLoading ? "Loading" : isPro ? "Pro plan" : "Free plan"}
          </div>
        </div>

        <div style={styles.hero}>
          <div style={styles.iconBox}>💳</div>

          <div>
            <div style={styles.kicker}>Billing</div>
            <h1 style={styles.title}>Manage your plan</h1>
            <p style={styles.subtitle}>
              Review your current plan, upgrade to Pro, and manage billing access for
              Text2Task.
            </p>
          </div>
        </div>

        <div style={styles.planCard}>
          <div>
            <div style={styles.planName}>
              {isPro ? "Text2Task Pro" : "Text2Task Free"}
            </div>

            <div style={styles.planDescription}>
              {isPro
                ? "300 AI actions per billing period, plus CSV export."
                : "30 AI actions over the lifetime of your account. Upgrade for 300 actions per billing period and CSV export."}
            </div>
          </div>

          <div style={styles.priceBox}>
            <div style={styles.price}>{isPro ? "$12.90" : "$0"}</div>
            <div style={styles.priceNote}>{isPro ? "/ month" : "Free plan"}</div>
          </div>
        </div>

        <BillingUsage purchaseComplete={params.get("credits") === "success"} />

        <div className="tt-billing-features">
          <Feature title="AI text extraction" enabled />
          <Feature title="AI image extraction" enabled />
          <Feature title="Projects" enabled />
          <Feature title="Archive & restore" enabled />
          <Feature title="Dashboard analytics" enabled />
          <Feature title="CSV export" enabled={isPro} />
        </div>

        {recoveryNotice ? (
          <div
            role={recoveryNotice.kind === "status" ? "status" : "alert"}
            aria-live="polite"
            style={styles.recoveryBox}
          >
            {recoveryNotice.message}
          </div>
        ) : null}

        {actionError ? (
          <div role="alert" style={styles.errorBox}>
            {actionError}
          </div>
        ) : null}

        <div style={styles.actions}>
          {isPro ? (
            hasBillingPortal ? (
              <>
                <button
                  type="button"
                  onClick={openBillingPortal}
                  disabled={isPortalLoading}
                  style={{
                    ...styles.primaryButton,
                    opacity: isPortalLoading ? 0.7 : 1,
                    cursor: isPortalLoading ? "not-allowed" : "pointer",
                  }}
                >
                  {isPortalLoading ? "Opening portal..." : "Manage subscription"}
                </button>

                <div style={styles.note}>
                  Opens Creem&apos;s secure billing portal in a new tab so you can
                  manage your subscription, payment method, invoices, and
                  cancellation.
                </div>
              </>
            ) : (
              <>
                <a href="/contact?from=dashboard" style={styles.secondaryButton}>
                  Contact billing support
                </a>

                <div style={styles.note}>
                  Need to update or cancel your subscription? Contact billing support and
                  we&apos;ll help with your Creem billing account.
                </div>
              </>
            )
          ) : (
            <button
              type="button"
              onClick={startCheckout}
              disabled={isCheckoutLoading}
              style={{
                ...styles.primaryButton,
                opacity: isCheckoutLoading ? 0.7 : 1,
                cursor: isCheckoutLoading ? "not-allowed" : "pointer",
              }}
            >
              {isCheckoutLoading ? "Opening checkout..." : "Upgrade to Pro"}
            </button>
          )}
        </div>
      </section>
    </RoutedDashboardShell>
  );
}

function BillingUsage({ purchaseComplete }: { purchaseComplete: boolean }) {
  const { summary, refresh } = useAiUsageSummary();
  useEffect(() => {
    if (!purchaseComplete) return;
    const timers = [2000, 5000, 10000].map((delay) => window.setTimeout(() => void refresh(), delay));
    return () => timers.forEach(window.clearTimeout);
  }, [purchaseComplete, refresh]);
  useEffect(() => {
    if (!purchaseComplete || !summary) return;
    try {
      const previous = sessionStorage.getItem(CREDIT_CHECKOUT_BALANCE);
      if (previous !== null && summary.creditBalance > Number(previous)) {
        sessionStorage.removeItem(CREDIT_CHECKOUT_BALANCE);
        showToast(`AI actions added. ${summary.actionsLeft} AI actions left.`, "success");
      }
    } catch { /* Billing shows the live refreshed balance if storage is unavailable. */ }
  }, [purchaseComplete, summary]);

  return (
    <section aria-labelledby="ai-usage-title" style={{ margin: "20px 0" }}>
      <h2 id="ai-usage-title">AI usage</h2>
      {summary ? (
        <div aria-live="polite">
          <p>{summary.used} of {summary.allowance} included actions used {summary.plan === "pro" ? "this billing period" : "over the life of your account"}.</p>
          <p>{summary.resetAt ? `Renews ${formatBillingDate(summary.resetAt)}.` : "Your Free allowance is a one-time total."}</p>
          <p>
            {summary.creditBalance} purchased {summary.creditBalance === 1 ? "action" : "actions"} available.
            {summary.nearestExpiry && ` Next expiry ${formatBillingDate(summary.nearestExpiry)}.`}
          </p>
        </div>
      ) : (
        <button type="button" onClick={() => void refresh()}>Refresh AI usage</button>
      )}
      <p>Credit packs are available on both plans, last 12 months, and are used after your plan allowance. Failed AI actions are free.</p>
      <CreditPackButtons balance={summary?.creditBalance} />
    </section>
  );
}

function Feature({ title, enabled }: { title: string; enabled: boolean }) {
  return (
    <div style={styles.featureItem}>
      <span
        style={{
          ...styles.featureDot,
          background: enabled ? "#22c55e" : "#cbd5e1",
        }}
      />
      <span style={styles.featureText}>{title}</span>
      <span style={enabled ? styles.enabledText : styles.lockedText}>
        {enabled ? "Included" : "Pro"}
      </span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  card: {
    width: "100%",
    maxWidth: 960,
    margin: "0 auto",
    borderRadius: 28,
    border: "1px solid rgba(226,232,240,0.92)",
    background:
      "linear-gradient(180deg, rgba(255,255,255,0.99), rgba(248,250,252,0.78))",
    boxShadow:
      "0 18px 44px rgba(15,23,42,0.055), inset 0 1px 0 rgba(255,255,255,0.96)",
    padding: "clamp(14px, 3vw, 30px)",
  },

  topRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 16,
    marginBottom: 26,
  },

  backLink: {
    minHeight: 34,
    padding: "0 12px",
    borderRadius: 999,
    display: "inline-flex",
    alignItems: "center",
    color: "#1d4ed8",
    background: "rgba(239,246,255,0.72)",
    border: "1px solid rgba(191,219,254,0.86)",
    textDecoration: "none",
    fontSize: 12,
    fontWeight: 900,
  },

  planBadge: {
    height: 30,
    padding: "0 12px",
    borderRadius: 999,
    display: "inline-flex",
    alignItems: "center",
    fontSize: 11,
    fontWeight: 950,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
  },

  proBadge: {
    color: "#166534",
    background: "rgba(34,197,94,0.12)",
    border: "1px solid rgba(34,197,94,0.22)",
  },

  freeBadge: {
    color: "#1d4ed8",
    background: "rgba(59,130,246,0.10)",
    border: "1px solid rgba(59,130,246,0.18)",
  },

  hero: {
    display: "flex",
    alignItems: "center",
    gap: 18,
    marginBottom: 28,
  },

  iconBox: {
    width: 58,
    height: 58,
    borderRadius: 20,
    display: "grid",
    placeItems: "center",
    color: "#1d4ed8",
    background:
      "linear-gradient(135deg, rgba(239,246,255,0.98), rgba(255,255,255,0.98))",
    border: "1px solid rgba(191,219,254,0.92)",
    fontSize: 23,
    fontWeight: 950,
    boxShadow:
      "0 12px 24px rgba(37,99,235,0.075), inset 0 1px 0 rgba(255,255,255,0.96)",
  },

  kicker: {
    color: "#2563eb",
    fontSize: 12,
    fontWeight: 950,
    textTransform: "uppercase",
    letterSpacing: "0.10em",
    marginBottom: 6,
  },

  title: {
    margin: 0,
    color: "#0f172a",
    fontSize: 34,
    lineHeight: 1,
    fontWeight: 950,
    letterSpacing: "-0.055em",
  },

  subtitle: {
    margin: "8px 0 0",
    color: "#64748b",
    fontSize: 15,
    lineHeight: 1.6,
    fontWeight: 650,
    maxWidth: 640,
  },

  planCard: {
    borderRadius: 24,
    border: "1px solid rgba(191,219,254,0.76)",
    background:
      "linear-gradient(135deg, rgba(239,246,255,0.72), rgba(255,255,255,0.96))",
    padding: 22,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 18,
    marginBottom: 16,
  },

  planName: {
    color: "#0f172a",
    fontSize: 20,
    fontWeight: 950,
    letterSpacing: "-0.035em",
    marginBottom: 6,
  },

  planDescription: {
    color: "#64748b",
    fontSize: 14,
    lineHeight: 1.6,
    fontWeight: 700,
    maxWidth: 620,
  },

  priceBox: {
    textAlign: "right",
    flexShrink: 0,
  },

  price: {
    color: "#2563eb",
    fontSize: 32,
    fontWeight: 950,
    letterSpacing: "-0.05em",
  },

  priceNote: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: 850,
  },

  featureItem: {
    minHeight: 46,
    borderRadius: 16,
    border: "1px solid rgba(226,232,240,0.95)",
    background: "#ffffff",
    padding: "0 14px",
    display: "flex",
    alignItems: "center",
    gap: 10,
  },

  featureDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    flexShrink: 0,
  },

  featureText: {
    color: "#0f172a",
    fontSize: 13,
    fontWeight: 850,
    flex: 1,
  },

  enabledText: {
    color: "#15803d",
    fontSize: 11,
    fontWeight: 950,
  },

  lockedText: {
    color: "#1d4ed8",
    fontSize: 11,
    fontWeight: 950,
  },

  actions: {
    marginTop: 24,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
  },

  recoveryBox: {
    marginTop: 18,
    borderRadius: 16,
    border: "1px solid rgba(147,197,253,0.58)",
    background: "rgba(239,246,255,0.86)",
    color: "#1e3a8a",
    padding: "12px 14px",
    fontSize: 13,
    lineHeight: 1.5,
    fontWeight: 800,
  },

  errorBox: {
    marginTop: 18,
    borderRadius: 16,
    border: "1px solid rgba(248,113,113,0.34)",
    background: "rgba(254,242,242,0.9)",
    color: "#b91c1c",
    padding: "12px 14px",
    fontSize: 13,
    lineHeight: 1.5,
    fontWeight: 800,
  },

  primaryButton: {
    minHeight: 46,
    padding: "0 20px",
    borderRadius: 15,
    border: "none",
    background: "linear-gradient(135deg, #2563eb, #1d4ed8)",
    color: "#ffffff",
    fontSize: 14,
    fontWeight: 950,
    boxShadow: "0 14px 28px rgba(37,99,235,0.20)",
  },

  secondaryButton: {
    minHeight: 44,
    padding: "0 18px",
    borderRadius: 15,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    background: "#ffffff",
    color: "#0f172a",
    border: "1px solid rgba(203,213,225,0.95)",
    fontSize: 14,
    fontWeight: 950,
    textDecoration: "none",
  },

  note: {
    color: "#475569",
    fontSize: 13,
    lineHeight: 1.5,
    fontWeight: 700,
    maxWidth: 560,
  },
};
