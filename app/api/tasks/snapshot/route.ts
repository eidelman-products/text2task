import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  dashboardTasksNoStoreHeaders,
  loadDashboardTasksForUser,
  type DashboardTasksView,
} from "@/lib/tasks/load-dashboard-tasks.server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SnapshotTasksView = Exclude<DashboardTasksView, "stats">;

async function countSavedWorkRows({
  supabase,
  userId,
  table,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  table: "projects" | "tasks";
}) {
  const { count, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("deleted_at", null);

  if (error) {
    throw new Error(error.message || `Failed to count ${table}.`);
  }

  return count ?? 0;
}

function normalizeSnapshotView(value: string | null): SnapshotTasksView {
  if (value === "archived") return "archived";
  if (value === "all") return "all";
  return "active";
}

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { ok: false, code: "UNAUTHORIZED", error: "Unauthorized" },
        { status: 401, headers: dashboardTasksNoStoreHeaders }
      );
    }

    const view = normalizeSnapshotView(new URL(req.url).searchParams.get("view"));
    const [
      activeTasks,
      archivedTasks,
      statsTasks,
      allTasks,
      projectCount,
      taskCount,
    ] = await Promise.all([
      loadDashboardTasksForUser({
        supabase,
        userId: user.id,
        view: "active",
      }),
      loadDashboardTasksForUser({
        supabase,
        userId: user.id,
        view: "archived",
      }),
      loadDashboardTasksForUser({
        supabase,
        userId: user.id,
        view: "stats",
      }),
      view === "all"
        ? loadDashboardTasksForUser({
            supabase,
            userId: user.id,
            view: "all",
          })
        : Promise.resolve(null),
      countSavedWorkRows({
        supabase,
        userId: user.id,
        table: "projects",
      }),
      countSavedWorkRows({
        supabase,
        userId: user.id,
        table: "tasks",
      }),
    ]);
    const tasks =
      view === "active"
        ? activeTasks
        : view === "archived"
          ? archivedTasks
          : allTasks ?? [];
    const savedWork = {
      projectCount,
      taskCount,
      hasSavedWork: projectCount > 0 || taskCount > 0,
    };

    return NextResponse.json(
      {
        ok: true,
        view,
        tasks,
        activeTasks,
        archivedTasks,
        statsTasks,
        savedWork,
      },
      {
        headers: dashboardTasksNoStoreHeaders,
      }
    );
  } catch {
    console.error("tasks snapshot GET unexpected error");

    return NextResponse.json(
      {
        ok: false,
        code: "TASK_SNAPSHOT_FAILED",
        error: "Could not load your task dashboard. Please try again.",
      },
      { status: 500, headers: dashboardTasksNoStoreHeaders }
    );
  }
}
