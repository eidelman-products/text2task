import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isOwnerEmail } from "@/lib/auth/owner.server";
import { deploymentCreemMode } from "@/lib/billing/creem-api.server";
import { metadataMatchesUser, readSnapshotDetails, readSubscriptionEvidence } from "@/lib/billing/creem-evidence.server";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const input = z.strictObject({
  after: z.uuid().optional(),
  applyPlan: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
const candidates = z.array(z.object({
  user_id: z.uuid(), customer_id: z.string().nullable(), subscription_id: z.string(),
  last_event_id: z.string().nullable(), corroborated: z.boolean(), has_snapshot: z.boolean(),
  snapshot_conflict: z.boolean(), status: z.string().nullable(), cancels: z.boolean(),
}));
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email_confirmed_at || !isOwnerEmail(user.email)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid backfill request" }, { status: 400, headers });

  try {
    const mode = deploymentCreemMode();
    const product = process.env.CREEM_PRODUCT_ID?.trim();
    if (!product) throw new Error("Missing product");
    const { data, error } = await supabaseAdmin.rpc("creem_backfill_candidates", { p_after: parsed.data.after ?? null });
    if (error) throw new Error("Could not load backfill candidates");
    const page = candidates.parse(data);
    const ready = [];
    const manualReview = [];
    let covered = 0;

    for (const row of page) {
      if (row.snapshot_conflict || !row.customer_id) {
        manualReview.push({ userId: row.user_id, reason: "local_identity_conflict" });
        continue;
      }
      if (row.has_snapshot) {
        covered++;
        continue;
      }
      try {
        const provider = await readSubscriptionEvidence(row.subscription_id, row.customer_id, product);
        const hasProviderOwner = !!(provider?.metadata?.user_id || provider?.metadata?.userId);
        if (!provider || (hasProviderOwner && !metadataMatchesUser(provider.metadata, row.user_id)) ||
            (!hasProviderOwner && !row.corroborated)) {
          manualReview.push({ userId: row.user_id, reason: "provider_identity_conflict" });
          continue;
        }
        const start = provider.current_period_start_date;
        const end = provider.current_period_end_date;
        if (!start || !end || Date.parse(start) > Date.now() || Date.parse(end) <= Date.now() ||
            !["active", "paid", "trialing", "scheduled_cancel"].includes(provider.status) ||
            !["active", "paid", "trialing", "scheduled_cancel"].includes(row.status ?? "") ||
            (provider.status === "scheduled_cancel") !== row.cancels ||
            (provider.status === "trialing") !== (row.status === "trialing")) {
          manualReview.push({ userId: row.user_id, reason: "provider_state_conflict" });
          continue;
        }
        ready.push({
          p_user_id: row.user_id, p_customer_id: row.customer_id, p_subscription_id: row.subscription_id,
          p_last_event_id: row.last_event_id, p_mode: mode, p_status: provider.status,
          p_start: start, p_end: end, p_details: readSnapshotDetails(provider),
        });
      } catch {
        manualReview.push({ userId: row.user_id, reason: "provider_unavailable" });
      }
    }

    const plan = createHash("sha256").update(JSON.stringify({ mode, ready, manualReview })).digest("hex");
    const next = page.length === 200 ? page.at(-1)?.user_id : null;
    if (!parsed.data.applyPlan) {
      return NextResponse.json({ plan, ready: ready.length, covered, manualReview, next }, { headers });
    }
    if (plan !== parsed.data.applyPlan) {
      return NextResponse.json({ error: "Backfill plan changed. Run the dry run again." }, { status: 409, headers });
    }

    let applied = 0;
    for (const item of ready) {
      const result = await supabaseAdmin.rpc("backfill_creem_snapshot", item);
      if (!result.error && result.data === true) applied++;
      else manualReview.push({ userId: item.p_user_id, reason: "snapshot_write_conflict" });
    }
    return NextResponse.json({ applied, covered, manualReview, next }, { headers });
  } catch {
    return NextResponse.json({ error: "Backfill unavailable" }, { status: 503, headers });
  }
}
