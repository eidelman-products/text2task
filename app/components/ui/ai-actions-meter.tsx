import Link from "next/link";
import type { AiUsageSummary } from "@/lib/ai/usage-summary";
import { formatBillingDate } from "@/lib/ai/format-billing-date";
import { Card, ProgressBar } from "./primitives";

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
  const expanded = variant === "expanded";

  return (
    <Card className="tt-meter" data-variant={variant}>
      <div className="tt-meter-heading">
        <strong>{planLabel}</strong>
        {summary && (
          <span>
            {expanded ? `${summary.used} of ${summary.allowance} included actions used` : `${summary.used} / ${summary.allowance}`}
          </span>
        )}
      </div>
      {summary ? (
        <>
          <ProgressBar
            label={`${summary.used} of ${summary.allowance} included AI actions used`}
            value={summary.used}
            max={summary.allowance}
            showValue={false}
          />
          <dl>
            <div>
              <dt>{summary.resetAt || summary.plan === "pro" ? "Renews" : "Included actions"}</dt>
              <dd>{summary.resetAt
                ? <time dateTime={summary.resetAt}>{formatBillingDate(summary.resetAt)}</time>
                : summary.plan === "free" ? "Lifetime total" : "Date unavailable"}</dd>
            </div>
            <div><dt>Purchased actions</dt><dd>{summary.creditBalance}</dd></div>
            {summary.nearestExpiry && (
              <div>
                <dt>Next expiry</dt>
                <dd><time dateTime={summary.nearestExpiry}>{formatBillingDate(summary.nearestExpiry)}</time></dd>
              </div>
            )}
          </dl>
          {summary.actionsLeft === 0 && <p className="tt-meter-exhausted">No AI actions left</p>}
        </>
      ) : <p role="status">{loading ? "Loading AI usage…" : "Usage unavailable"}</p>}
      {linkToBilling && (
        <Link href="/dashboard/billing" className="tt-meter-link tt-focus">
          {currentPlan === "free" ? "Upgrade to Pro" : "View billing"}
        </Link>
      )}
    </Card>
  );
}
