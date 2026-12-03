import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dashboardTasksNoStoreHeaders } from "@/lib/tasks/load-dashboard-tasks.server";
import { loadUnscheduledProjects } from "@/lib/calendar/load-unscheduled-projects.server";

export async function GET() {
  try {
    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.id) {
      return NextResponse.json({ code: "UNAUTHORIZED", error: "Unauthorized" }, { status: 401 });
    }

    const result = await loadUnscheduledProjects({ supabase, userId: user.id });

    if (!result.ok) {
      return NextResponse.json({ code: result.status === 400 ? "INVALID_REQUEST" : result.status === 401 ? "UNAUTHORIZED" : result.status === 404 ? "NOT_FOUND" : "CALENDAR_REQUEST_FAILED", error: result.error }, { status: result.status });
    }

    return NextResponse.json(
      { success: true, items: result.items },
      { headers: dashboardTasksNoStoreHeaders }
    );
  } catch {
    console.error("Unscheduled projects route error");

    return NextResponse.json(
      {
        code: "INTERNAL_ERROR",
        error: "Failed to load unscheduled projects.",
      },
      { status: 500 }
    );
  }
}
