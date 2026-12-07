import { redirect } from "next/navigation";

export default async function ProjectsAlias({ searchParams }: {
  searchParams: Promise<{ taskId?: string | string[]; projectId?: string | string[] }>;
}) {
  const { taskId, projectId } = await searchParams;
  const value = Array.isArray(taskId) ? taskId[0] : taskId;
  const params = new URLSearchParams({ view: "tasks" });
  if (value) params.set("taskId", value);
  const project = Array.isArray(projectId) ? projectId[0] : projectId;
  if (project) params.set("projectId", project);
  redirect(`/dashboard?${params}`);
}
