import { useCallback, useState } from "react";
import { showToast } from "@/app/components/ui/toast";
import type { TaskRow } from "./task-types";

type UseTaskSingleDeleteArgs = {
  flatTasks: TaskRow[];
  allNormalizedTasks: TaskRow[];
  normalizedStatsTasks: TaskRow[];
  permanentlyDeleteTask: (taskId: number) => Promise<void>;
};

export function useTaskSingleDelete({
  flatTasks,
  allNormalizedTasks,
  normalizedStatsTasks,
  permanentlyDeleteTask,
}: UseTaskSingleDeleteArgs) {
  const [singleDeleteTask, setSingleDeleteTask] = useState<TaskRow | null>(null);
  const [isSingleDeleting, setIsSingleDeleting] = useState(false);

  const requestSinglePermanentDelete = useCallback(
    (taskId: number) => {
      const task =
        flatTasks.find((item) => item.id === taskId) ||
        allNormalizedTasks.find((item) => item.id === taskId) ||
        normalizedStatsTasks.find((item) => item.id === taskId) ||
        null;

      if (!task) {
        showToast("Could not find this task", "error");
        return;
      }

      setSingleDeleteTask(task);
    },
    [flatTasks, allNormalizedTasks, normalizedStatsTasks]
  );

  const closeSingleDeleteConfirm = useCallback(() => {
    if (isSingleDeleting) return;
    setSingleDeleteTask(null);
  }, [isSingleDeleting]);

  const confirmSinglePermanentDelete = useCallback(async () => {
    if (!singleDeleteTask) return;

    try {
      setIsSingleDeleting(true);
      await permanentlyDeleteTask(singleDeleteTask.id);
      showToast("Task deleted permanently", "success");
      setSingleDeleteTask(null);
    } catch (error) {
      console.error("Permanent delete failed:", error);
      showToast("Could not delete this task permanently", "error");
    } finally {
      setIsSingleDeleting(false);
    }
  }, [singleDeleteTask, permanentlyDeleteTask]);

  return {
    singleDeleteTask,
    isSingleDeleting,
    requestSinglePermanentDelete,
    closeSingleDeleteConfirm,
    confirmSinglePermanentDelete,
  };
}
