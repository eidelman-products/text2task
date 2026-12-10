import Link from "next/link";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { Card, ProgressBar } from "./primitives";

const billingDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const expiryMonth = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" });

function getBalanceState({ actionsLeft, allowance, creditBalance }: AiUsageSummary) {
  if (actionsLeft === 0) return "exhausted";
  return actionsLeft <= Math.max(5, (allowance + creditBalance) * 0.1) ? "low" : "available";
}

export function AiActionsMeter({
  summary,
  variant = "compact",
  plan,
  loading = false,
  linkToBilling = true,
}: {
  summary: AiUsageSummary | null;
  variant?: "compact" | "expanded";
  plan?: AiUsageSummary["plan"];
  loading?: boolean;
  linkToBilling?: boolean;
}) {
  const currentPlan = summary?.plan ?? plan;
  const planLabel = currentPlan ? currentPlan === "pro" ? "Pro plan" : "Free plan" : "AI actions";
  const balanceState = summary && getBalanceState(summary);
  const complimentary = summary?.source === "complimentary";
  const needsMore = !complimentary && (balanceState === "low" || balanceState === "exhausted");
  const billingLabel = needsMore ? "Get more actions" : currentPlan === "free" ? "Upgrade to Pro" : "View billing";

  return (
    <Card className="tt-meter" data-variant={variant}>
      {summary ? (
        <>
          {complimentary && <strong className="tt-meter-heading">Pro (complimentary)</strong>}
          <p className="tt-meter-balance" data-state={balanceState}>
            {balanceState === "exhausted"
              ? "No AI actions left"
              : `${summary.actionsLeft} AI ${summary.actionsLeft === 1 ? "action" : "actions"} left`}
          </p>
          <ProgressBar
            label={`${summary.used} of ${summary.allowance} included AI actions used`}
            value={summary.used}
            max={summary.allowance}
            showValue={false}
          />
          <p className="tt-meter-detail">
            {summary.used} of {summary.allowance}
            {summary.plan === "free" ? " free · lifetime" : summary.resetAt && (
              <> · Resets <time dateTime={summary.resetAt}>{billingDate.format(new Date(summary.resetAt))}</time></>
            )}
          </p>
          {!complimentary && summary.renewsAt && <p className="tt-meter-detail">Renews <time dateTime={summary.renewsAt}>{billingDate.format(new Date(summary.renewsAt))}</time></p>}
          {complimentary && summary.accessEndsAt && <p className="tt-meter-detail">Access ends <time dateTime={summary.accessEndsAt}>{billingDate.format(new Date(summary.accessEndsAt))}</time></p>}
          {summary.creditBalance > 0 && (
            <p className="tt-meter-detail">
              +{summary.creditBalance} purchased
              {summary.nearestExpiry && (
                <> · expires <time dateTime={summary.nearestExpiry}>{expiryMonth.format(new Date(summary.nearestExpiry))}</time></>
              )}
            </p>
          )}
        </>
      ) : (
        <>
          <strong className="tt-meter-heading">{planLabel}</strong>
          <p role="status">{loading ? "Loading AI usage…" : "Usage unavailable"}</p>
        </>
      )}
      {linkToBilling && (
        <div className="tt-meter-links">
          <Link href="/dashboard/billing" className="tt-meter-link tt-focus">{billingLabel}</Link>
          {balanceState === "exhausted" && currentPlan === "free" && (
            <Link href="/dashboard/billing" className="tt-meter-link tt-focus">Upgrade to Pro</Link>
          )}
        </div>
      )}
    </Card>
  );
}
