import "server-only";

import { z } from "zod";

// Embed the task in the resource read so both associations come from one snapshot.
export const SHARE_RESOURCE_ASSOCIATION_COLUMNS =
  "project_id, task_id, task:tasks!task_resources_task_id_fkey(user_id, project_id, deleted_at)";

const shareResourceAssociationSchema = z.object({
  project_id: z.string().nullable(),
  task_id: z.number().nullable(),
  task: z.object({
    user_id: z.string(),
    project_id: z.string().nullable(),
    deleted_at: z.string().nullable(),
  }).nullable(),
});

export function isShareResourceInProject(
  row: unknown,
  userId: string,
  projectId: string
): boolean {
  const parsed = shareResourceAssociationSchema.safeParse(row);
  if (!parsed.success) return false;
  const resource = parsed.data;

  if (resource.project_id !== null && resource.project_id !== projectId) return false;
  if (resource.task_id === null) return resource.project_id === projectId;

  return resource.task?.user_id === userId &&
    resource.task.project_id === projectId &&
    resource.task.deleted_at === null;
}
