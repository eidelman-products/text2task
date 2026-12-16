import { useRef, useState } from "react";
import { showToast } from "@/app/components/ui/toast";
import type { ProjectBudgetEdit } from "@/lib/tasks/project-edits";

export class ProjectUpdateError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export async function requestProjectUpdate(projectId: string, field: string, value: string, budget?: ProjectBudgetEdit): Promise<unknown> {
  const response = await fetch("/api/projects/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, field, value, budget }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new ProjectUpdateError(typeof data?.error === "string" ? data.error : "Could not update the project.", response.status);
  }

  return data?.project ?? null;
}

type SavedStatus = { status: string; completed_at?: string | null };

function readProjectStatus(value: unknown, projectId: string): SavedStatus {
  if (!value || typeof value !== "object" ||
    !("id" in value) || value.id !== projectId ||
    !("status" in value) || typeof value.status !== "string") {
    throw new Error("The server did not confirm the project status.");
  }
  const completedAt = "completed_at" in value ? value.completed_at : undefined;
  return { status: value.status, completed_at: typeof completedAt === "string" || completedAt === null ? completedAt : undefined };
}

export async function requestProjectStatus(projectId: string, status: string) {
  const result = await requestProjectUpdate(projectId, "status", status);
  return readProjectStatus(result, projectId);
}

export function useProjectStatusMove(onSaved: (projectId: string, fields: SavedStatus) => void) {
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState<Record<string, string>>({});

  async function move(projectId: string, status: string) {
    if (inFlight.current.has(projectId)) return;

    inFlight.current.add(projectId);
    setPending((current) => ({ ...current, [projectId]: status }));

    try {
      onSaved(projectId, await requestProjectStatus(projectId, status));
      showToast("Project status updated", "success");
    } catch {
      showToast("Could not change project status. The previous status was restored.", "error");
    } finally {
      inFlight.current.delete(projectId);
      setPending((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
    }
  }

  return { pending, move };
}
