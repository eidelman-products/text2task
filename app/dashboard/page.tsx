import DashboardClient from "../components/dashboard-client";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { parseDashboardWorkspaceView } from "@/lib/dashboard/workspace-navigation";
import { isClientShareEnabled } from "@/lib/share/share-availability.server";
import { z } from "zod";

type DashboardPageProps = {
  searchParams: Promise<{ view?: string | string[]; taskId?: string | string[]; projectId?: string | string[] }>;
};

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const appUser = await requireDashboardUser();

  const { view, taskId, projectId } = await searchParams;
  const rawView = Array.isArray(view) ? view[0] : view;
  const rawTaskId = Array.isArray(taskId) ? taskId[0] : taskId;
  const parsedTaskId = rawTaskId ? Number(rawTaskId) : NaN;
  const initialTaskId = Number.isFinite(parsedTaskId) ? parsedTaskId : null;
  const initialProjectId = z.string().uuid().safeParse(Array.isArray(projectId) ? projectId[0] : projectId).data ?? null;
  const initialView = initialTaskId === null && !initialProjectId ? parseDashboardWorkspaceView(rawView) : "tasks";

  return (
    <DashboardClient
      key={`${initialView}:${initialTaskId ?? ""}:${initialProjectId ?? ""}`}
      email={appUser.email}
      userId={appUser.id}
      initialPlan={appUser.plan}
      initialView={initialView}
      initialTaskId={initialTaskId}
      initialProjectId={initialProjectId}
      clientShareEnabled={isClientShareEnabled()}
    />
  );
}
