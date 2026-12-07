import { redirect } from "next/navigation";

export default async function ProjectsAlias({ searchParams }: {
  searchParams: Promise<{ taskId?: string | string[] }>;
}) {
  const { taskId } = await searchParams;
  const value = Array.isArray(taskId) ? taskId[0] : taskId;
  const params = new URLSearchParams({ view: "tasks" });
  if (value) params.set("taskId", value);
  redirect(`/dashboard?${params}`);
}
