import DashboardClient from "../components/dashboard-client";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { parseDashboardWorkspaceView } from "@/lib/dashboard/workspace-navigation";
import { isClientShareEnabled } from "@/lib/share/share-availability.server";

type DashboardPageProps = {
  searchParams: Promise<{ view?: string | string[]; taskId?: string | string[] }>;
};

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const appUser = await requireDashboardUser();

  const { view, taskId } = await searchParams;
  const rawView = Array.isArray(view) ? view[0] : view;
  const rawTaskId = Array.isArray(taskId) ? taskId[0] : taskId;
  const parsedTaskId = rawTaskId ? Number(rawTaskId) : NaN;
  const initialTaskId = Number.isFinite(parsedTaskId) ? parsedTaskId : null;
  const initialView = initialTaskId === null ? parseDashboardWorkspaceView(rawView) : "tasks";

  return (
    <DashboardClient
      key={`${initialView}:${initialTaskId ?? ""}`}
      email={appUser.email}
      userId={appUser.id}
      initialPlan={appUser.plan}
      initialView={initialView}
      initialTaskId={initialTaskId}
      clientShareEnabled={isClientShareEnabled()}
    />
  );
}
