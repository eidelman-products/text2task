import { NextResponse } from "next/server";
import { getAiUsageSummary } from "@/lib/ai/usage-summary.server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    }
    const summary = await getAiUsageSummary(user);
    if (!summary) throw new Error("AI usage profile unavailable");
    return NextResponse.json(summary, { headers });
  } catch {
    return NextResponse.json({ error: "Could not load AI usage" }, { status: 503, headers });
  }
}
