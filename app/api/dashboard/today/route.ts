import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isClientShareEnabled } from "@/lib/share/share-availability.server";
import { readAllRows } from "@/lib/supabase/read-all-rows";
import { dashboardTasksNoStoreHeaders } from "@/lib/tasks/load-dashboard-tasks.server";
import { todayDataSchema } from "@/lib/dashboard/today-data";

const PREVIEW_SIZE = 6;

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const projectsQuery = supabase.from("projects")
    .select("id,title,client_id,client_name,status,is_archived,amount,amount_value,currency_code,deadline_date,deadline_text,created_at")
    .eq("user_id", user.id).is("deleted_at", null).order("created_at", { ascending: false }).order("id");
  const activityQuery = supabase.from("project_timeline_events")
    .select("id,project_id,event_type,event_title,event_summary,next_status:new_value->>status,created_at,projects!inner(id)")
    .eq("user_id", user.id).is("projects.deleted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PREVIEW_SIZE);
  const messagesQuery = isClientShareEnabled() ? supabase.from("share_messages")
    .select("id,project_id,author_display_name,body,created_at,projects!inner(id)", { count: "exact" })
    .eq("user_id", user.id).eq("author_type", "client").eq("status", "new").is("projects.deleted_at", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PREVIEW_SIZE) : null;

  const [projects, activity, messages] = await Promise.all([
    readAllRows((from, to) => projectsQuery.range(from, to)),
    activityQuery,
    messagesQuery,
  ]);
  const projectRows = todayDataSchema.shape.projects.safeParse(projects.error ? null : projects.data);
  const messageRows = todayDataSchema.shape.messages.safeParse(messages
    ? messages.error || messages.count == null ? null : { count: messages.count, items: messages.data }
    : { count: 0, items: [] });
  const activityRows = todayDataSchema.shape.activity.safeParse(activity.error ? null : activity.data);
  return NextResponse.json({
    projects: projectRows.success ? projectRows.data : null,
    messages: messageRows.success ? messageRows.data : null,
    activity: activityRows.success ? activityRows.data : null,
  }, { headers: dashboardTasksNoStoreHeaders });
}
