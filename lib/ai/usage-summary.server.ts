import "server-only";

import { AI_QUOTA_LIMITS } from "@/lib/ai/quota-config.server";
import { aiUsageSummarySchema } from "@/lib/ai/usage-summary";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ensureUser } from "@/lib/supabase/ensureUser";

export async function getAiUsageSummary(user: { id: string; email?: string }) {
  async function read() {
    const { data, error } = await supabaseAdmin.rpc("get_ai_usage_summary", {
      p_user_id: user.id,
      p_free_limit: AI_QUOTA_LIMITS.freeLifetime,
      p_pro_limit: AI_QUOTA_LIMITS.proMonthly,
    });
    if (error) throw new Error("Could not load AI usage");
    return data === null ? null : aiUsageSummarySchema.parse(data);
  }

  const summary = await read();
  if (summary || !user.email) return summary;
  await ensureUser({ id: user.id, email: user.email });
  return read();
}
