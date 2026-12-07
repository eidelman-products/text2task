import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { unreadClientMessages } from "@/lib/dashboard/client-messages.server";
import { dashboardTasksNoStoreHeaders } from "@/lib/tasks/load-dashboard-tasks.server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await unreadClientMessages(supabase, user.id, true);
  if (result?.error) return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  return NextResponse.json({ count: result?.count ?? 0 }, { headers: dashboardTasksNoStoreHeaders });
}
