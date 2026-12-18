import { useCallback, useRef, useState } from "react";
import { showToast } from "@/app/components/ui/toast";
import type { TaskRow } from "./task-types";

export type BulkPendingAction =
  | "mark_done"
  | "mark_in_progress"
  | "archive"
  | "restore"
  | "delete"
  | null;

type ProjectBulkActionTarget =
  | { kind: "project"; projectId: string }
  | { kind: "legacy_task_group"; taskIds: number[] };

type UseTaskBulkActionsArgs = {
  selectedTaskIds: number[];
  tasks: TaskRow[];
  clearSelection: () => void;
  refreshTasks: () => Promise<void> | void;
};

export function describeBulkTargets(targets: ProjectBulkActionTarget[]) {
  const projects = targets.filter(target => target.kind === "project").length;
  const tasks = targets.reduce((sum, target) => sum + (target.kind === "legacy_task_group" ? target.taskIds.length : 0), 0);
  return [
    projects && `${projects} ${projects === 1 ? "project" : "projects"}`,
    tasks && `${tasks} ${tasks === 1 ? "task" : "tasks"}`,
  ].filter(Boolean).join(" and ");
}

export function useTaskBulkActions({
  selectedTaskIds,
  tasks,
  clearSelection,
  refreshTasks,
}: UseTaskBulkActionsArgs) {
  const [pendingBulkAction, setPendingBulkAction] =
    useState<BulkPendingAction>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const pendingBulkActionRef = useRef<BulkPendingAction>(null);

  const startBulkAction = useCallback((action: Exclude<BulkPendingAction, null>) => {
    if (pendingBulkActionRef.current) return false;

    pendingBulkActionRef.current = action;
    setPendingBulkAction(action);
    return true;
  }, []);

  const finishBulkAction = useCallback(() => {
    pendingBulkActionRef.current = null;
    setPendingBulkAction(null);
  }, []);

  const handleBulkStatus = useCallback(
    async (nextStatus: string) => {
      const ids = [...selectedTaskIds];
      const action =
        nextStatus === "Done" ? "mark_done" : "mark_in_progress";

      if (ids.length === 0 || !startBulkAction(action)) return;

      try {
        const response = await fetch("/api/tasks/bulk-status", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            taskIds: ids,
            status: nextStatus,
          }),
        });
        const data = await response.json();

        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || "Bulk task status update failed");
        }

        clearSelection();
        showToast(`${ids.length} ${ids.length === 1 ? "task" : "tasks"} marked ${nextStatus.toLowerCase()}`, "success");

        try {
          await refreshTasks();
        } catch (refreshError) {
          console.error("Bulk status refresh failed:", refreshError);
          showToast("Tasks updated. Refresh Projects to see them.", "info");
        }
      } catch (error) {
        console.error("Bulk status update failed:", error);
        showToast("Could not update selected tasks", "error");
      } finally {
        finishBulkAction();
      }
    },
    [
      selectedTaskIds,
      clearSelection,
      refreshTasks,
      startBulkAction,
      finishBulkAction,
    ]
  );

  const runBulkProjectAction = useCallback(
    async (action: "archive" | "restore") => {
      if (selectedTaskIds.length === 0 || !startBulkAction(action)) return;

      try {
        const targets = buildBulkActionTargets(selectedTaskIds, tasks);

        if (targets.length === 0) {
          throw new Error("No selected projects could be resolved");
        }

        const response = await fetch("/api/projects/bulk-action", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action,
            targets,
          }),
        });
        const data = await response.json();

        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || `Bulk project ${action} failed`);
        }

        clearSelection();
        showToast(`${describeBulkTargets(targets)} ${action === "archive" ? "archived" : "restored"}`, "success");

        try {
          await refreshTasks();
        } catch (refreshError) {
          console.error(`Bulk ${action} refresh failed:`, refreshError);
          showToast("Changes saved. Refresh Projects to see them.", "info");
        }
      } catch (error) {
        console.error(`Bulk ${action} failed:`, error);
        showToast(action === "archive"
            ? "Could not archive the selection."
            : "Could not restore the selection.", "error");
      } finally {
        finishBulkAction();
      }
    },
    [
      selectedTaskIds,
      tasks,
      refreshTasks,
      clearSelection,
      startBulkAction,
      finishBulkAction,
    ]
  );

  const handleBulkArchive = useCallback(
    () => runBulkProjectAction("archive"),
    [runBulkProjectAction]
  );

  const handleBulkRestore = useCallback(
    () => runBulkProjectAction("restore"),
    [runBulkProjectAction]
  );

  const openBulkDeleteConfirm = useCallback(() => {
    if (selectedTaskIds.length === 0 || pendingBulkActionRef.current) return;
    setShowBulkDeleteConfirm(true);
  }, [selectedTaskIds.length]);

  const closeBulkDeleteConfirm = useCallback(() => {
    if (pendingBulkActionRef.current) return;
    setShowBulkDeleteConfirm(false);
  }, []);

  const confirmBulkPermanentDelete = useCallback(async () => {
    if (!startBulkAction("delete")) return;

    try {
      const targets = buildBulkActionTargets(selectedTaskIds, tasks);

      if (targets.length === 0) {
        throw new Error("No selected projects could be resolved");
      }

      const response = await fetch("/api/projects/bulk-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "soft_delete",
          targets,
        }),
      });
      const data = await response.json();

      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "Bulk project delete failed");
      }

      clearSelection();
      setShowBulkDeleteConfirm(false);
      showToast(`${describeBulkTargets(targets)} deleted`, "success");

      try {
        await refreshTasks();
      } catch (refreshError) {
        console.error("Bulk delete refresh failed:", refreshError);
        showToast("Deletion completed. Refresh Projects to see the changes.", "info");
      }
    } catch (error) {
      console.error("Bulk permanent delete failed:", error);
      showToast("Could not delete the selection. Refresh Projects and try again.", "error");
    } finally {
      finishBulkAction();
    }
  }, [
    selectedTaskIds,
    tasks,
    refreshTasks,
    clearSelection,
    startBulkAction,
    finishBulkAction,
  ]);

  const resetBulkDeleteConfirm = useCallback(() => {
    if (pendingBulkActionRef.current) return;
    setShowBulkDeleteConfirm(false);
  }, []);

  const isBulkDeleting = pendingBulkAction === "delete";

  // Use the same deduplicated project and standalone task targets as the request.
  let deleteSelection = "";
  if (showBulkDeleteConfirm) {
    try {
      deleteSelection = describeBulkTargets(buildBulkActionTargets(selectedTaskIds, tasks));
    } catch {
      // A stale selection cannot be resolved. The existing submit guard handles it.
    }
  }

  return {
    deleteSelection,
    pendingBulkAction,
    isBulkDeleting,
    showBulkDeleteConfirm,
    handleBulkStatus,
    handleBulkArchive,
    handleBulkRestore,
    openBulkDeleteConfirm,
    closeBulkDeleteConfirm,
    confirmBulkPermanentDelete,
    resetBulkDeleteConfirm,
  };
}

function buildBulkActionTargets(
  selectedTaskIds: number[],
  tasks: TaskRow[]
): ProjectBulkActionTarget[] {
  const selectedIds = new Set(selectedTaskIds);
  const resolvedTaskIds = new Set<number>();
  const projectIds = new Set<string>();
  const legacyTaskIds = new Set<number>();

  tasks.forEach((task) => {
    if (!selectedIds.has(task.id)) return;

    resolvedTaskIds.add(task.id);
    const projectId = task.project_id || task.project?.id || "";

    if (projectId) {
      projectIds.add(projectId);
      return;
    }

    legacyTaskIds.add(task.id);
  });

  if (resolvedTaskIds.size !== selectedIds.size) {
    throw new Error("One or more selected tasks could not be resolved");
  }

  const targets: ProjectBulkActionTarget[] = Array.from(projectIds).map(
    (projectId) => ({
      kind: "project",
      projectId,
    })
  );

  if (legacyTaskIds.size > 0) {
    targets.push({
      kind: "legacy_task_group",
      taskIds: Array.from(legacyTaskIds),
    });
  }

  return targets;
}
