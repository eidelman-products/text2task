"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { toast } from "sonner";
import TasksView, {
  TaskArchiveView,
  TaskRow,
} from "./dashboard/tasks-view";
import { trackBeginCheckout } from "@/lib/analytics/events";
import ExtractWorkspace from "./dashboard/extract-workspace";
import DashboardShell from "./dashboard/dashboard-shell";
import DashboardSidebarProfile from "./dashboard/dashboard-sidebar-profile";
import FirstRunDashboard from "./dashboard/first-run-dashboard";
import DashboardOverviewV3 from "./dashboard/overview-v3/dashboard-overview-v3";
import {
  type TaskPriorityFilter,
  type TaskSortOption,
} from "./dashboard/task-filters";
import { buildTaskProjectGroups } from "./dashboard/tasks/task-utils";
import { filterAndSortProjects, type ProjectStatus } from "./dashboard/projects/projects-model";
import { requestProjectUpdate, useProjectStatusMove } from "./dashboard/projects/use-project-status-move";
import { getIncomeAnalytics } from "@/lib/tasks/get-income-analytics";
import { buildPriorityProjectSummary } from "./dashboard/overview-v3/dashboard-priority-work-utils";
import {
  buildTaskCopyText,
  escapeCsvValue,
  getPaidCompletedProgress,
  normalizeTaskFromApi,
} from "./dashboard/dashboard-helpers";
import {
  DEFAULT_DASHBOARD_WORKSPACE_VIEW,
  getDashboardWorkspaceViewLabel,
  type DashboardWorkspaceView,
} from "@/lib/dashboard/workspace-navigation";
import { useTrackProductView } from "@/lib/activity/use-track-product-view.client";

type DashboardClientProps = {
  email: string;
  userId: string;
  initialPlan: "free" | "pro";
  /**
   * The workspace view to render on mount, already validated by the server
   * boundary (app/dashboard/page.tsx) from `?view=`. Defaults to the
   * standard dashboard view when omitted, preserving every existing
   * caller's behavior. Only consulted once, on initial state -- normal
   * in-page tab clicks never touch the URL (see handleNavChange below).
   */
  initialView?: DashboardWorkspaceView;
  initialTaskId?: number | null;
  /**
   * Server-computed Client Share availability (lib/share/share-availability
   * .server.ts, evaluated in app/dashboard/page.tsx), threaded down as a
   * plain boolean the same way `initialPlan` already is. This is a UX-only
   * visibility gate -- the real security boundary is each
   * app/api/share-links/** route's own server-side assertClientShareEnabled()
   * call, which this prop never replaces.
   */
  clientShareEnabled: boolean;
};

type DashboardNav = DashboardWorkspaceView;
type TasksApiView = TaskArchiveView | "stats";

type TasksSnapshot = {
  tasks: TaskRow[];
  activeTasks: TaskRow[];
  archivedTasks: TaskRow[];
  statsTasks: TaskRow[];
  savedWork: SavedWorkState | null;
};

type SavedWorkState = {
  projectCount: number;
  taskCount: number;
  hasSavedWork: boolean;
};

type ProjectUpdateAppliedResult = {
  focusTaskId?: number | null;
  projectId?: string | null;
  project?: AppliedProjectEntity | null;
  projectTasks?: unknown[];
  dashboardTasks?: unknown[];
};

type AppliedProjectEntity = NonNullable<TaskRow["project"]> & {
  client?: TaskRow["client"] | null;
};

type ProjectRefreshPatch = {
  projectId?: string | null;
  project?: AppliedProjectEntity | null;
};

type ProjectTaskSnapshotPatch = {
  projectId: string;
  tasks: TaskRow[];
};

type DashboardTaskSnapshotPatch = {
  tasks: TaskRow[];
};

function isDoneTask(task: TaskRow) {
  return String(task.status || "").trim().toLowerCase() === "done";
}

function isDeletedTask(task: TaskRow) {
  return Boolean(task.deleted_at);
}

function isActiveTask(task: TaskRow) {
  return !task.is_archived && !isDeletedTask(task);
}

function replaceTaskInList(list: TaskRow[], updatedTask: TaskRow) {
  return list.map((task) => (task.id === updatedTask.id ? updatedTask : task));
}

function syncProjectAcrossTaskList(list: TaskRow[], updatedTask: TaskRow) {
  if (!updatedTask?.project || !updatedTask?.project_id) {
    return replaceTaskInList(list, updatedTask);
  }

  return replaceTaskInList(list, updatedTask).map((task) => {
    const taskProjectId = task.project_id || task.project?.id || "";

    if (taskProjectId !== updatedTask.project_id) return task;

    return {
      ...task,
      project: updatedTask.project,
      project_id: updatedTask.project_id,
    };
  });
}

function upsertTaskInList(list: TaskRow[], updatedTask: TaskRow) {
  const exists = list.some((task) => task.id === updatedTask.id);

  if (!exists) {
    return [updatedTask, ...list];
  }

  return replaceTaskInList(list, updatedTask);
}

function replaceProjectInTaskList(
  list: TaskRow[],
  projectId: string,
  updatedProject: AppliedProjectEntity
) {
  const { client: updatedClient, ...updatedProjectFields } = updatedProject;

  return list.map((task) =>
    task.project_id === projectId || task.project?.id === projectId
      ? {
          ...task,
          project_id: projectId,
          ...(updatedClient
            ? {
                client: {
                  ...(task.client || {
                    id: updatedClient.id || "",
                    name:
                      updatedClient.name ||
                      updatedProjectFields.client_name ||
                      "Unassigned",
                  }),
                  ...updatedClient,
                  name:
                    updatedClient.name ||
                    updatedProjectFields.client_name ||
                    task.client?.name ||
                    "Unassigned",
                },
                client_phone: updatedClient.phone ?? null,
                client_email: updatedClient.email ?? null,
                client_notes: updatedClient.notes ?? null,
                contact_name:
                  updatedProjectFields.contact_name ??
                  updatedClient.contact_name ??
                  null,
              }
            : {}),
          project: {
            ...(task.project || { id: projectId }),
            ...updatedProjectFields,
            id: updatedProjectFields.id || projectId,
          },
        }
      : task
  );
}

function getTaskProjectId(task: TaskRow) {
  return task.project_id || task.project?.id || "";
}

function replaceProjectTaskRowsInList(
  list: TaskRow[],
  projectId: string,
  projectTasks: TaskRow[]
) {
  const snapshotTasks = projectTasks.filter(
    (task) => getTaskProjectId(task) === projectId
  );

  if (snapshotTasks.length === 0) return list;

  const unrelatedTasks = list.filter(
    (task) => getTaskProjectId(task) !== projectId
  );
  const seenTaskIds = new Set<number>();
  const uniqueSnapshotTasks = snapshotTasks.filter((task) => {
    if (seenTaskIds.has(task.id)) return false;
    seenTaskIds.add(task.id);
    return true;
  });

  return [...uniqueSnapshotTasks, ...unrelatedTasks];
}

function replaceActiveTaskRowsInStatsList(
  list: TaskRow[],
  activeTasks: TaskRow[]
) {
  const nonActiveTasks = list.filter((task) => !isActiveTask(task));
  const map = new Map<number, TaskRow>();

  for (const task of activeTasks) {
    map.set(task.id, normalizeStatsTask(task, false));
  }

  for (const task of nonActiveTasks) {
    if (!map.has(task.id)) {
      map.set(task.id, normalizeStatsTask(task));
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bTime - aTime;
  });
}

function removeTaskFromList(list: TaskRow[], taskId: number) {
  return list.filter((task) => task.id !== taskId);
}

function markTaskDeletedInList(list: TaskRow[], taskId: number) {
  const nowIso = new Date().toISOString();

  return list.map((task) =>
    task.id === taskId
      ? {
          ...task,
          deleted_at: task.deleted_at || nowIso,
          is_archived: true,
          archived_at: task.archived_at || nowIso,
        }
      : task
  );
}

function normalizeStatsTask(task: TaskRow, forcedArchiveState?: boolean) {
  return {
    ...task,
    is_archived:
      typeof forcedArchiveState === "boolean"
        ? forcedArchiveState
        : Boolean(task.is_archived),
    deleted_at: task.deleted_at ?? null,
    archived_at: task.archived_at ?? null,
    completed_at: task.completed_at ?? null,
  };
}

function mergeTaskStatsSources({
  statsTasks,
  activeTasks,
  archivedTasks,
}: {
  statsTasks: TaskRow[];
  activeTasks: TaskRow[];
  archivedTasks: TaskRow[];
}) {
  const map = new Map<number, TaskRow>();

  for (const task of statsTasks) {
    map.set(task.id, normalizeStatsTask(task));
  }

  for (const task of activeTasks) {
    const existing = map.get(task.id);

    map.set(task.id, {
      ...(existing || task),
      ...normalizeStatsTask(task, false),
      deleted_at: existing?.deleted_at ?? task.deleted_at ?? null,
      completed_at: existing?.completed_at ?? task.completed_at ?? null,
    });
  }

  for (const task of archivedTasks) {
    const existing = map.get(task.id);

    map.set(task.id, {
      ...(existing || task),
      ...normalizeStatsTask(task, true),
      deleted_at: existing?.deleted_at ?? task.deleted_at ?? null,
      archived_at:
        existing?.archived_at ?? task.archived_at ?? new Date().toISOString(),
      completed_at: existing?.completed_at ?? task.completed_at ?? null,
    });
  }

  return Array.from(map.values()).sort((a, b) => {
    const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bTime - aTime;
  });
}

async function fetchTasksSnapshot(
  view: TaskArchiveView
): Promise<TasksSnapshot> {
  const res = await fetch(`/api/tasks/snapshot?view=${view}`, {
    method: "GET",
    cache: "no-store",
  });

  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || "Failed to load task snapshot");
  }

  const normalizeRows = (rows: unknown) =>
    Array.isArray(rows) ? rows.map(normalizeTaskFromApi) : [];
  const rawSavedWork =
    data.savedWork && typeof data.savedWork === "object"
      ? data.savedWork
      : null;
  const projectCount = Number(rawSavedWork?.projectCount);
  const taskCount = Number(rawSavedWork?.taskCount);
  const normalizedSavedWork =
    Number.isFinite(projectCount) && Number.isFinite(taskCount)
      ? {
          projectCount,
          taskCount,
          hasSavedWork: projectCount > 0 || taskCount > 0,
        }
      : null;

  return {
    tasks: normalizeRows(data.tasks),
    activeTasks: normalizeRows(data.activeTasks),
    archivedTasks: normalizeRows(data.archivedTasks),
    statsTasks: normalizeRows(data.statsTasks),
    savedWork: normalizedSavedWork,
  };
}

export default function DashboardClient({
  email,
  userId,
  initialPlan,
  initialView,
  initialTaskId = null,
  clientShareEnabled,
}: DashboardClientProps) {
  const [activeNav, setActiveNav] = useState<DashboardNav>(
    initialView ?? DEFAULT_DASHBOARD_WORKSPACE_VIEW
  );
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [plan] = useState<"free" | "pro">(initialPlan);

  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [allTasksForStats, setAllTasksForStats] = useState<TaskRow[]>([]);
  const [savedWork, setSavedWork] = useState<SavedWorkState | null>(null);
  const [archiveView, setArchiveView] = useState<TaskArchiveView>("active");

  const [isLoadingTasks, setIsLoadingTasks] = useState(true);
  const [tasksError, setTasksError] = useState("");

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | "all">("all");
  const [clientFilter, setClientFilter] = useState("");
  const [priorityFilter, setPriorityFilter] =
    useState<TaskPriorityFilter>("all");
  const [sortOption, setSortOption] = useState<TaskSortOption>("deadline-asc");
  const [highlightedTaskId, setHighlightedTaskId] = useState<number | null>(
    initialTaskId
  );

  const [savingTaskIds, setSavingTaskIds] = useState<Record<number, boolean>>(
    {}
  );
  const [savedTaskIds, setSavedTaskIds] = useState<Record<number, boolean>>({});
  const [deletingTaskIds, setDeletingTaskIds] = useState<
    Record<number, boolean>
  >({});
  const [copiedTaskIds, setCopiedTaskIds] = useState<Record<number, boolean>>(
    {}
  );
  const [isBillingLoading, setIsBillingLoading] = useState(false);

  const saveTimersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>(
    {}
  );
  const copyTimersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>(
    {}
  );
  const dashboardTaskSnapshotRef = useRef<DashboardTaskSnapshotPatch | null>(
    null
  );
  const projectTaskSnapshotRef = useRef<ProjectTaskSnapshotPatch | null>(null);

  const visibleStatsTasks = useMemo(
    () => allTasksForStats.filter((task) => !isDeletedTask(task)),
    [allTasksForStats]
  );

  const activeTasksForStats = useMemo(
    () => allTasksForStats.filter(isActiveTask),
    [allTasksForStats]
  );

  useTrackProductView(
    activeNav === "extract"
      ? { eventName: "extract_viewed", route: "/dashboard" }
      : activeNav === "tasks"
        ? { eventName: "tasks_viewed", route: "/dashboard" }
        : { eventName: "dashboard_viewed", route: "/dashboard" }
  );

  const completedTasksForStats = useMemo(
    () =>
      allTasksForStats.filter(
        (task) => isDoneTask(task) || Boolean(task.completed_at)
      ),
    [allTasksForStats]
  );

  const stats = useMemo(() => {
    const total = activeTasksForStats.length;
    const high = activeTasksForStats.filter(
      (task) => String(task.priority || "").trim().toLowerCase() === "high"
    ).length;
    const open = activeTasksForStats.filter((task) => !isDoneTask(task)).length;
    const done = completedTasksForStats.length;

    return { total, high, open, done };
  }, [activeTasksForStats, completedTasksForStats]);

  const incomeAnalytics = useMemo(
    () => getIncomeAnalytics(visibleStatsTasks),
    [visibleStatsTasks]
  );

  const progressStats = useMemo(
    () => getPaidCompletedProgress(visibleStatsTasks),
    [visibleStatsTasks]
  );

  const priorityWork = useMemo(() => {
    return buildPriorityProjectSummary(activeTasksForStats);
  }, [activeTasksForStats]);

  const { pending: pendingProjectStatuses, move: moveProjectStatus } = useProjectStatusMove((projectId, fields) => {
    const patch = {
      id: projectId,
      status: fields.status,
      ...(fields.completed_at !== undefined ? { completed_at: fields.completed_at } : {}),
    };
    setTasks((current) => replaceProjectInTaskList(current, projectId, patch));
    setAllTasksForStats((current) => replaceProjectInTaskList(current, projectId, patch));
  });

  const allProjects = useMemo(() => {
    if (activeNav !== "tasks") return [];
    return buildTaskProjectGroups(tasks.map((task) => {
      const projectId = getTaskProjectId(task);
      const status = pendingProjectStatuses[projectId];
      return status ? { ...task, project: { ...task.project, id: projectId, status } } : task;
    }));
  }, [activeNav, pendingProjectStatuses, tasks]);

  const visibleProjects = useMemo(() => filterAndSortProjects(allProjects, {
    search: searchTerm, status: statusFilter, priority: priorityFilter, client: clientFilter, sort: sortOption,
  }), [allProjects, searchTerm, statusFilter, priorityFilter, clientFilter, sortOption]);

  const visibleTasks = useMemo(() => visibleProjects.flatMap((project) => project.tasks), [visibleProjects]);
  const projectSavingTaskIds = useMemo(() => {
    const saving = { ...savingTaskIds };
    for (const task of tasks) {
      if (pendingProjectStatuses[getTaskProjectId(task)]) saving[task.id] = true;
    }
    return saving;
  }, [pendingProjectStatuses, savingTaskIds, tasks]);

  function handleNavChange(nav: DashboardNav) {
    setActiveNav(nav);
    setIsMobileSidebarOpen(false);
  }

  function handleArchiveViewChange(view: TaskArchiveView) {
    setArchiveView(view);
    setSearchTerm("");
    setStatusFilter("all");
    setPriorityFilter("all");
    setClientFilter("");
    setSortOption("deadline-asc");
  }

  async function fetchTasksFromServer(
    viewOverride: TasksApiView = archiveView
  ): Promise<TaskRow[]> {
    const res = await fetch(`/api/tasks?view=${viewOverride}`, {
      method: "GET",
      cache: "no-store",
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Failed to load tasks");
    }

    return (data.tasks || []).map(normalizeTaskFromApi);
  }

  const refreshTasks = useCallback(
    async (
      viewOverride: TaskArchiveView = archiveView,
      patch?: ProjectRefreshPatch
    ) => {
      const {
        tasks: mappedTasks,
        statsTasks: mappedStatsTasks,
        activeTasks: mappedActiveTasks,
        archivedTasks: mappedArchivedTasks,
        savedWork: mappedSavedWork,
      } = await fetchTasksSnapshot(viewOverride);

      const pendingDashboardSnapshot = dashboardTaskSnapshotRef.current;
      const pendingSnapshot = projectTaskSnapshotRef.current;
      const patchProjectId = patch?.projectId || null;
      const patchProject = patch?.project || null;
      const nextAllTasksForStats = mergeTaskStatsSources({
        statsTasks: mappedStatsTasks,
        activeTasks: mappedActiveTasks,
        archivedTasks: mappedArchivedTasks,
      });
      const nextTasks = pendingDashboardSnapshot
        ? pendingDashboardSnapshot.tasks
        : pendingSnapshot
        ? replaceProjectTaskRowsInList(
            mappedTasks,
            pendingSnapshot.projectId,
            pendingSnapshot.tasks
          )
        : patchProjectId && patchProject
          ? replaceProjectInTaskList(mappedTasks, patchProjectId, patchProject)
          : mappedTasks;
      const nextStatsTasks = pendingDashboardSnapshot
        ? replaceActiveTaskRowsInStatsList(
            nextAllTasksForStats,
            pendingDashboardSnapshot.tasks
          )
        : pendingSnapshot
        ? replaceProjectTaskRowsInList(
            nextAllTasksForStats,
            pendingSnapshot.projectId,
            pendingSnapshot.tasks
          )
        : patchProjectId && patchProject
          ? replaceProjectInTaskList(
              nextAllTasksForStats,
              patchProjectId,
              patchProject
            )
          : nextAllTasksForStats;

      setTasks(nextTasks);
      setAllTasksForStats(nextStatsTasks);
      setSavedWork(mappedSavedWork);

      if (pendingDashboardSnapshot) {
        dashboardTaskSnapshotRef.current = null;
      }

      if (pendingSnapshot) {
        projectTaskSnapshotRef.current = null;
      }
    },
    [archiveView]
  );

  async function handleProjectUpdateApplied(result: ProjectUpdateAppliedResult) {
    const focusTaskId =
      typeof result.focusTaskId === "number" && Number.isFinite(result.focusTaskId)
        ? result.focusTaskId
        : null;
    const dashboardTaskSnapshot = Array.isArray(result.dashboardTasks)
      ? result.dashboardTasks
          .filter((task) => task && typeof task === "object")
          .map(normalizeTaskFromApi)
      : [];
    const projectTaskSnapshot = Array.isArray(result.projectTasks)
      ? result.projectTasks
          .filter((task) => task && typeof task === "object")
          .map(normalizeTaskFromApi)
      : [];
    const projectId =
      typeof result.projectId === "string" && result.projectId.trim()
        ? result.projectId.trim()
        : result.project?.id ||
          projectTaskSnapshot.map(getTaskProjectId).find(Boolean) ||
          null;
    const updatedProject = result.project || null;

    setActiveNav("tasks");
    setArchiveView("active");
    setSearchTerm("");
    setStatusFilter("all");
    setPriorityFilter("all");
    setSortOption("created-desc");

    if (dashboardTaskSnapshot.length > 0) {
      dashboardTaskSnapshotRef.current = {
        tasks: dashboardTaskSnapshot,
      };
      setTasks(dashboardTaskSnapshot);
      setAllTasksForStats((prev) =>
        replaceActiveTaskRowsInStatsList(prev, dashboardTaskSnapshot)
      );
    } else if (projectId && projectTaskSnapshot.length > 0) {
      projectTaskSnapshotRef.current = {
        projectId,
        tasks: projectTaskSnapshot,
      };
      setTasks((prev) =>
        replaceProjectTaskRowsInList(prev, projectId, projectTaskSnapshot)
      );
      setAllTasksForStats((prev) =>
        replaceProjectTaskRowsInList(prev, projectId, projectTaskSnapshot)
      );
    } else {
      await refreshTasks("active", {
        projectId,
        project: updatedProject,
      });
    }

    if (focusTaskId) {
      setHighlightedTaskId(null);

      window.setTimeout(() => {
        setHighlightedTaskId(focusTaskId);
      }, 0);
    }
  }

  async function refreshStatsOnly() {
    const {
      statsTasks: mappedStatsTasks,
      activeTasks: mappedActiveTasks,
      archivedTasks: mappedArchivedTasks,
      savedWork: mappedSavedWork,
    } = await fetchTasksSnapshot(archiveView);

    setAllTasksForStats(
      mergeTaskStatsSources({
        statsTasks: mappedStatsTasks,
        activeTasks: mappedActiveTasks,
        archivedTasks: mappedArchivedTasks,
      })
    );
    setSavedWork(mappedSavedWork);
  }

  async function handleBilling() {
    if (isBillingLoading) return;

    try {
      setIsBillingLoading(true);

      const res = await fetch("/api/creem/checkout", {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || "Failed to open billing");
      }

      if (data?.url) {
        trackBeginCheckout();
        window.location.href = data.url;
        return;
      }

      throw new Error("Billing URL missing");
    } catch (error) {
      console.error(error);
      toast.error("Billing failed", {
        description:
          (error instanceof Error && error.message) ||
          "Could not open billing right now.",
      });
    } finally {
      setIsBillingLoading(false);
    }
  }

  function exportVisibleTasksToCsv() {
    if (plan === "free") {
      toast.error("CSV export is a Pro feature", {
        description:
          "Upgrade to Pro to export your tasks and client data as CSV.",
        action: {
          label: "Upgrade",
          onClick: handleBilling,
        },
      });
      return;
    }

    if (!visibleTasks.length) {
      toast.warning("No tasks to export", {
        description: "Change the filters or add tasks first.",
      });
      return;
    }

    const headers = [
      "Client",
      "Task",
      "Amount",
      "Deadline",
      "Phone",
      "Email",
      "Notes",
      "Priority",
      "Status",
      "Archived",
      "Source",
    ];

    const rows = visibleTasks.map((task) => [
      task.client?.name?.trim() || "Unassigned",
      task.task || "",
      task.amount || "",
      task.deadline || "",
      task.client?.phone || task.client_phone || "",
      task.client?.email || task.client_email || "",
      task.client?.notes || task.client_notes || "",
      task.priority || "",
      task.status || "",
      task.is_archived ? "Yes" : "No",
      task.source || "",
    ]);

    const csvContent = [
      headers.map(escapeCsvValue).join(","),
      ...rows.map((row) => row.map((cell) => escapeCsvValue(cell)).join(",")),
    ].join("\n");

    const blob = new Blob([csvContent], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateStamp = new Date().toISOString().slice(0, 10);

    link.href = url;
    link.setAttribute("download", `text2task-tasks-${dateStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast.success("CSV exported", {
      description: `${visibleTasks.length} task(s) exported successfully.`,
    });
  }

  function handleTasksSaved(rows: TaskRow[]) {
    if (!rows.length) return;

    const cleanRows = rows.map((row) => ({
      ...row,
      is_archived: false,
      deleted_at: null,
    }));

    setTasks((prev) => {
      if (archiveView === "archived") return prev;
      return [...[...cleanRows].reverse(), ...prev];
    });

    setAllTasksForStats((prev) =>
      mergeTaskStatsSources({
        statsTasks: [...[...cleanRows].reverse(), ...prev],
        activeTasks: cleanRows,
        archivedTasks: prev.filter(
          (task) => task.is_archived && !task.deleted_at
        ),
      })
    );
    setSavedWork((current) => ({
      projectCount: Math.max(current?.projectCount ?? 0, 1),
      taskCount: (current?.taskCount ?? 0) + cleanRows.length,
      hasSavedWork: true,
    }));

    toast.success("Tasks saved", {
      description:
        rows.length === 1
          ? "1 task was added to Projects."
          : `${rows.length} tasks were added to Projects.`,
    });
  }

  useEffect(() => {
    const saveTimers = saveTimersRef.current;
    const copyTimers = copyTimersRef.current;

    return () => {
      Object.values(saveTimers).forEach((timer) => clearTimeout(timer));
      Object.values(copyTimers).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  useEffect(() => {
    async function loadTasks() {
      try {
        setIsLoadingTasks(true);
        setTasksError("");

        await refreshTasks();
      } catch (error) {
        const message =
          (error instanceof Error && error.message) || "Failed to load tasks";
        setTasksError(message);
        toast.error("Could not load tasks", {
          description: message,
        });
      } finally {
        setIsLoadingTasks(false);
      }
    }

    void loadTasks();
  }, [userId, refreshTasks]);

  // Owner-analytics only: records that this user opened the dashboard, at
  // most once per 4-hour window (rate-limited server-side). Fire-and-forget
  // -- not awaited, no loading state, no retry, does not depend on
  // analytics-cookie consent, and must never affect dashboard rendering.
  // Deliberately a separate effect (depends only on userId, not
  // archiveView) so it does not re-fire on internal dashboard navigation.
  useEffect(() => {
    if (!userId) {
      return;
    }

    fetch("/api/activity/dashboard-visit", {
      method: "POST",
      keepalive: true,
    }).catch(() => {
      // Best-effort only; failures must never surface to the user.
    });
  }, [userId]);

  function markTaskSaved(taskId: number) {
    if (saveTimersRef.current[taskId]) {
      clearTimeout(saveTimersRef.current[taskId]);
    }

    setSavedTaskIds((prev) => ({
      ...prev,
      [taskId]: true,
    }));

    saveTimersRef.current[taskId] = setTimeout(() => {
      setSavedTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }, 1800);
  }

  function markTaskCopied(taskId: number) {
    if (copyTimersRef.current[taskId]) {
      clearTimeout(copyTimersRef.current[taskId]);
    }

    setCopiedTaskIds((prev) => ({
      ...prev,
      [taskId]: true,
    }));

    copyTimersRef.current[taskId] = setTimeout(() => {
      setCopiedTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }, 1800);
  }

  async function updateTaskStatus(
    taskId: number,
    status: string,
    options: {
      suppressErrorToast?: boolean;
      throwOnError?: boolean;
    } = {}
  ) {
    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;
    const isNextDone = String(status || "").trim().toLowerCase() === "done";
    const nowIso = new Date().toISOString();

    setSavingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    setSavedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });

    setTasks((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? {
              ...task,
              status,
              completed_at: isNextDone
                ? task.completed_at || nowIso
                : task.completed_at,
            }
          : task
      )
    );

    setAllTasksForStats((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? {
              ...task,
              status,
              completed_at: isNextDone
                ? task.completed_at || nowIso
                : task.completed_at,
            }
          : task
      )
    );

    try {
      const res = await fetch("/api/tasks/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          taskId,
          field: "status",
          value: status,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setTasks(previousTasks);
        setAllTasksForStats(previousAllTasks);
        throw new Error(data.error || "Failed to update task status");
      }

      const updatedTask = data.task ? normalizeTaskFromApi(data.task) : null;

      if (updatedTask) {
        setTasks((prev) => syncProjectAcrossTaskList(prev, updatedTask));
        setAllTasksForStats((prev) =>
          syncProjectAcrossTaskList(prev, updatedTask)
        );
      }

      markTaskSaved(taskId);
    } catch (error) {
      const message =
        (error instanceof Error && error.message) ||
        "Failed to update task status";
      console.error(error);
      setTasks(previousTasks);
      setAllTasksForStats(previousAllTasks);
      if (!options.suppressErrorToast) {
        toast.error("Status update failed", {
          description: message,
          action: {
            label: "Retry",
            onClick: () => updateTaskStatus(taskId, status),
          },
        });
      }

      if (options.throwOnError) {
        throw error;
      }
    } finally {
      setSavingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }

  async function updateTaskField(
    taskId: number,
    field: string,
    value: string
  ) {
    const currentTask = tasks.find((task) => task.id === taskId);
    if (!currentTask) return;

    const textFields = [
      "task",
      "amount",
      "deadline",
      "priority",
      "status",
      "phone",
      "email",
      "notes",
    ];

    if (!textFields.includes(field)) return;

    const normalizedValue =
      field === "amount"
        ? value === null || value === undefined
          ? ""
          : String(value).trim()
        : String(value ?? "").trim();

    let currentValue = "";

    if (field === "phone") {
      currentValue = String(
        currentTask.client?.phone ?? currentTask.client_phone ?? ""
      ).trim();
    } else if (field === "email") {
      currentValue = String(
        currentTask.client?.email ?? currentTask.client_email ?? ""
      ).trim();
    } else if (field === "notes") {
      currentValue = String(
        currentTask.client?.notes ?? currentTask.client_notes ?? ""
      ).trim();
    } else if (field === "task") {
      currentValue = String(currentTask.task ?? "").trim();
    } else if (field === "amount") {
      currentValue = String(currentTask.amount ?? "").trim();
    } else if (field === "deadline") {
      currentValue = String(
        currentTask.deadline_original_text || currentTask.deadline || ""
      ).trim();
    } else if (field === "priority") {
      currentValue = String(currentTask.priority ?? "").trim();
    } else if (field === "status") {
      currentValue = String(currentTask.status ?? "").trim();
    }

    if (currentValue === normalizedValue) {
      return;
    }

    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;

    setSavingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    setSavedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });

    function optimisticUpdate(task: TaskRow): TaskRow {
      if (task.id !== taskId) return task;

      if (field === "phone" || field === "email" || field === "notes") {
        return {
          ...task,
          client: task.client
            ? {
                ...task.client,
                [field]: normalizedValue === "" ? null : normalizedValue,
              }
            : null,
          ...(field === "phone"
            ? {
                client_phone: normalizedValue === "" ? null : normalizedValue,
              }
            : {}),
          ...(field === "email"
            ? {
                client_email: normalizedValue === "" ? null : normalizedValue,
              }
            : {}),
          ...(field === "notes"
            ? {
                client_notes: normalizedValue === "" ? null : normalizedValue,
              }
            : {}),
        };
      }

      if (field === "task") {
        return { ...task, task: normalizedValue };
      }

      if (field === "amount") {
        return { ...task, amount: normalizedValue };
      }

      if (field === "deadline") {
        return {
          ...task,
          deadline: normalizedValue,
          deadline_original_text: normalizedValue,
        };
      }

      if (field === "priority") {
        return { ...task, priority: normalizedValue };
      }

      if (field === "status") {
        const isNextDone =
          String(normalizedValue || "").trim().toLowerCase() === "done";

        return {
          ...task,
          status: normalizedValue,
          completed_at: isNextDone
            ? task.completed_at || new Date().toISOString()
            : task.completed_at,
        };
      }

      return task;
    }

    setTasks((prev) => prev.map(optimisticUpdate));
    setAllTasksForStats((prev) => prev.map(optimisticUpdate));

    try {
      const res = await fetch("/api/tasks/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          taskId,
          field,
          value:
            field === "amount" ||
            field === "phone" ||
            field === "email" ||
            field === "notes"
              ? normalizedValue === ""
                ? null
                : normalizedValue
              : normalizedValue,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setTasks(previousTasks);
        setAllTasksForStats(previousAllTasks);
        throw new Error(data.error || "Failed to update task");
      }

      const updatedTask = data.task ? normalizeTaskFromApi(data.task) : null;

      if (updatedTask) {
        setTasks((prev) => replaceTaskInList(prev, updatedTask));
        setAllTasksForStats((prev) => upsertTaskInList(prev, updatedTask));
      }

      markTaskSaved(taskId);

      toast.success("Task updated", {
        description: "Your change was saved successfully.",
      });
    } catch (error) {
      const message =
        (error instanceof Error && error.message) || "Failed to update task";
      console.error(error);
      setTasks(previousTasks);
      setAllTasksForStats(previousAllTasks);
      toast.error("Update failed", {
        description: message,
        action: {
          label: "Retry",
          onClick: () => updateTaskField(taskId, field, value),
        },
      });
    } finally {
      setSavingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }

  async function updateProjectField(
    projectId: string,
    field: string,
    value: string
  ) {
    if (!projectId) return;
    if (field === "status") {
      await moveProjectStatus(projectId, value.trim() || "New");
      return;
    }

    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;
    const affectedTaskIds = tasks
      .filter(
        (task) => task.project_id === projectId || task.project?.id === projectId
      )
      .map((task) => task.id);

    if (!affectedTaskIds.length) return;

    setSavingTaskIds((prev) => {
      const next = { ...prev };
      affectedTaskIds.forEach((id) => {
        next[id] = true;
      });
      return next;
    });

    setSavedTaskIds((prev) => {
      const next = { ...prev };
      affectedTaskIds.forEach((id) => {
        delete next[id];
      });
      return next;
    });

    function optimisticUpdate(task: TaskRow): TaskRow {
      if (task.project_id !== projectId && task.project?.id !== projectId) {
        return task;
      }

      const currentProject = task.project || {
        id: projectId,
      };

      return {
        ...task,
        project_id: projectId,
        project: {
          ...currentProject,
          ...(field === "title" ? { title: String(value ?? "").trim() } : {}),
          ...(field === "summary"
            ? { summary: String(value ?? "").trim() || null }
            : {}),
          ...(field === "amount" ? { amount: String(value ?? "").trim() } : {}),
          ...(field === "deadline"
            ? { deadline_text: String(value ?? "").trim() }
            : {}),
          ...(field === "priority"
            ? {
                priority: String(value ?? "").trim() || "Medium",
                priority_source: "user",
              }
            : {}),
          ...(field === "client_name"
            ? { client_name: String(value ?? "").trim() }
            : {}),
          ...(field === "contact_name"
            ? { contact_name: String(value ?? "").trim() || null }
            : {}),
        },
      };
    }

    setTasks((prev) => prev.map(optimisticUpdate));
    setAllTasksForStats((prev) => prev.map(optimisticUpdate));

    try {
      const updatedProject = await requestProjectUpdate(projectId, field, value);

      if (updatedProject) {
        setTasks((prev) =>
          replaceProjectInTaskList(prev, projectId, updatedProject)
        );
        setAllTasksForStats((prev) =>
          replaceProjectInTaskList(prev, projectId, updatedProject)
        );
      }

      affectedTaskIds.forEach((id) => markTaskSaved(id));

      toast.success("Project updated", {
        description: "Your project changes were saved successfully.",
      });
    } catch (error) {
      const message =
        (error instanceof Error && error.message) ||
        "Failed to update project";
      console.error(error);

      setTasks(previousTasks);
      setAllTasksForStats(previousAllTasks);

      toast.error("Project update failed", {
        description: message,
        action: {
          label: "Retry",
          onClick: () => updateProjectField(projectId, field, value),
        },
      });
    } finally {
      setSavingTaskIds((prev) => {
        const next = { ...prev };
        affectedTaskIds.forEach((id) => {
          delete next[id];
        });
        return next;
      });
    }
  }

  async function copyTask(taskId: number) {
    const task = tasks.find((item) => item.id === taskId);
    if (!task) {
      toast.error("Task not found", {
        description: "Could not find the task to copy.",
      });
      return;
    }

    const textToCopy = buildTaskCopyText(task);

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = textToCopy;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand("copy");
        document.body.removeChild(textArea);
      }

      markTaskCopied(taskId);

      toast.success("Task copied", {
        description: "Task details were copied to your clipboard.",
      });
    } catch (error) {
      console.error(error);
      toast.error("Copy failed", {
        description: "Could not copy this task. Please try again.",
      });
    }
  }

  async function archiveTask(taskId: number) {
    const taskToArchive = tasks.find((task) => task.id === taskId);

    if (!taskToArchive) {
      toast.error("Task not found", {
        description: "Could not find the task to archive.",
      });
      return;
    }

    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;
    const nowIso = new Date().toISOString();

    setDeletingTaskIds((prev) => ({
      ...prev,
      [taskId]: true,
    }));

    setSavedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });

    setSavingTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });

    setCopiedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });

    setTasks((prev) => {
      if (archiveView === "all") {
        return prev.map((task) =>
          task.id === taskId
            ? {
                ...task,
                is_archived: true,
                archived_at: task.archived_at || nowIso,
              }
            : task
        );
      }

      return removeTaskFromList(prev, taskId);
    });

    setAllTasksForStats((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? {
              ...task,
              is_archived: true,
              archived_at: task.archived_at || nowIso,
            }
          : task
      )
    );

    try {
      const res = await fetch("/api/tasks/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ taskId, mode: "archive" }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to archive task");
      }

      toast.success("Task archived", {
        description: taskToArchive.task
          ? `"${taskToArchive.task}" is now in Archive.`
          : "The task is now in Archive.",
      });

      try {
        await refreshStatsOnly();
      } catch (refreshError) {
        console.error(
          "Task archived, but task statistics refresh failed:",
          refreshError
        );
        toast.warning(
          "Task archived, but dashboard statistics could not refresh. Please refresh the workspace."
        );
      }
    } catch (error) {
      const message =
        (error instanceof Error && error.message) || "Failed to archive task";
      console.error(error);

      setTasks(previousTasks);
      setAllTasksForStats(previousAllTasks);

      toast.error("Archive failed", {
        description: message,
        action: {
          label: "Retry",
          onClick: () => archiveTask(taskId),
        },
      });
    } finally {
      setDeletingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }

  async function restoreTask(taskId: number) {
    const taskToRestore = tasks.find((task) => task.id === taskId);

    if (!taskToRestore) {
      toast.error("Task not found", {
        description: "Could not find the task to restore.",
      });
      return;
    }

    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;

    setDeletingTaskIds((prev) => ({ ...prev, [taskId]: true }));

    setTasks((prev) => {
      if (archiveView === "archived") {
        return removeTaskFromList(prev, taskId);
      }

      return prev.map((task) =>
        task.id === taskId
          ? { ...task, is_archived: false, archived_at: null }
          : task
      );
    });

    setAllTasksForStats((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? { ...task, is_archived: false, archived_at: null }
          : task
      )
    );

    try {
      const res = await fetch("/api/tasks/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          taskId,
          field: "restore",
          value: true,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to restore task");
      }

      const updatedTask = data.task ? normalizeTaskFromApi(data.task) : null;

      if (updatedTask) {
        setAllTasksForStats((prev) => upsertTaskInList(prev, updatedTask));

        if (archiveView === "all") {
          setTasks((prev) => replaceTaskInList(prev, updatedTask));
        }
      }

      toast.success("Task restored", {
        description: "The task is back in your active workspace.",
      });

      try {
        await refreshStatsOnly();
      } catch (refreshError) {
        console.error(
          "Task restored, but task statistics refresh failed:",
          refreshError
        );
        toast.warning(
          "Task restored, but dashboard statistics could not refresh. Please refresh the workspace."
        );
      }
    } catch (error) {
      const message =
        (error instanceof Error && error.message) || "Failed to restore task";
      console.error(error);

      setTasks(previousTasks);
      setAllTasksForStats(previousAllTasks);

      toast.error("Restore failed", {
        description: message,
        action: {
          label: "Retry",
          onClick: () => restoreTask(taskId),
        },
      });
    } finally {
      setDeletingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }

  async function permanentlyDeleteTask(taskId: number) {
    const taskToDelete = tasks.find((task) => task.id === taskId);

    if (!taskToDelete) {
      throw new Error("Could not find the task to delete.");
    }

    const previousTasks = tasks;
    const previousAllTasks = allTasksForStats;

    setDeletingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    setTasks((prev) => removeTaskFromList(prev, taskId));
    setAllTasksForStats((prev) => markTaskDeletedInList(prev, taskId));

    try {
      try {
        const res = await fetch("/api/tasks/delete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ taskId, mode: "permanent" }),
        });

        const data = await res.json();

        if (!res.ok) {
          throw new Error(data.error || "Failed to permanently delete task");
        }
      } catch (error) {
        console.error(error);

        setTasks(previousTasks);
        setAllTasksForStats(previousAllTasks);
        throw error;
      }

      try {
        await refreshTasks();
      } catch (refreshError) {
        console.error(
          "Task deleted, but task list refresh failed:",
          refreshError
        );
        toast.warning(
          "Task deleted, but the task list could not refresh. Please refresh the workspace."
        );
      }
    } finally {
      setDeletingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }

  function renderDashboard() {
    const showFirstRunDashboard =
      !isLoadingTasks && savedWork?.hasSavedWork === false;

    return (
      <div className="dashboard-page-root" style={dashboardPageRootStyle}>
        <style>{dashboardResponsiveCss}</style>

        {showFirstRunDashboard ? (
          <FirstRunDashboard
            onExtractFirstRequest={() => handleNavChange("extract")}
            onTryExample={() => handleNavChange("extract")}
          />
        ) : (
          <DashboardOverviewV3
            openTasks={stats.open}
            highPriority={stats.high}
            doneTasks={stats.done}
            progress={progressStats}
            priorityWork={priorityWork}
            activeTasks={activeTasksForStats}
            analytics={incomeAnalytics}
            userEmail={email}
            onGoToExtract={() => handleNavChange("extract")}
            onGoToTasks={() => handleNavChange("tasks")}
          />
        )}
      </div>
    );
  }

  function renderExtract() {
    return (
      <ExtractWorkspace
        plan={plan}
        existingTasks={visibleStatsTasks}
        fetchTasksFromServer={() => fetchTasksFromServer("active")}
        onTasksSaved={handleTasksSaved}
        onGoToTasks={() => handleNavChange("tasks")}
      />
    );
  }

  function renderContent() {
    switch (activeNav) {
      case "extract":
        return renderExtract();

      case "tasks":
        return (
          <TasksView
            clientShareEnabled={clientShareEnabled}
            userId={userId}
            canExport={plan === "pro"}
            isLoadingTasks={isLoadingTasks}
            tasksError={tasksError}
            tasks={tasks}
            allProjects={allProjects}
            visibleProjects={visibleProjects}
            visibleTasks={visibleTasks}
            savingTaskIds={projectSavingTaskIds}
            savedTaskIds={savedTaskIds}
            deletingTaskIds={deletingTaskIds}
            copiedTaskIds={copiedTaskIds}
            archiveView={archiveView}
            searchTerm={searchTerm}
            statusFilter={statusFilter}
            priorityFilter={priorityFilter}
            clientFilter={clientFilter}
            sortOption={sortOption}
            statsTasks={allTasksForStats}
            highlightedTaskId={highlightedTaskId}
            onArchiveViewChange={handleArchiveViewChange}
            onSearchTermChange={setSearchTerm}
            onStatusFilterChange={setStatusFilter}
            onPriorityFilterChange={setPriorityFilter}
            onClientFilterChange={setClientFilter}
            onSortOptionChange={setSortOption}
            onExportCsv={exportVisibleTasksToCsv}
            updateTaskStatus={updateTaskStatus}
            updateTaskField={updateTaskField}
            updateProjectField={updateProjectField}
            copyTask={copyTask}
            archiveTask={archiveTask}
            restoreTask={restoreTask}
            permanentlyDeleteTask={permanentlyDeleteTask}
            onRefreshTasks={refreshTasks}
            onProjectUpdateApplied={handleProjectUpdateApplied}
          />
        );

      case "dashboard":
      default:
        return renderDashboard();
    }
  }

  const sidebar = (
    <DashboardSidebarProfile
      email={email}
      plan={plan}
      mode="workspace"
      activeItem={{ kind: "workspace", view: activeNav }}
      onWorkspaceViewChange={handleNavChange}
    />
  );

  return (
    <DashboardShell
      sidebar={sidebar}
      activeNavLabel={getDashboardWorkspaceViewLabel(activeNav)}
      isMobileSidebarOpen={isMobileSidebarOpen}
      onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
      onCloseMobileSidebar={() => setIsMobileSidebarOpen(false)}
    >
      {renderContent()}
    </DashboardShell>
  );
}

const dashboardResponsiveCss = `
  .dashboard-page-root,
  .dashboard-page-root * {
    box-sizing: border-box;
  }

  .dashboard-page-root > * {
    width: 100%;
    max-width: 100%;
    min-width: 0;
  }

  @media (max-width: 900px) {
    .dashboard-page-root {
      gap: 16px !important;
    }
  }

  @media (min-width: 901px) {
    .dashboard-page-root {
      gap: 18px !important;
    }
  }
`;

const dashboardPageRootStyle: CSSProperties = {
  width: "100%",
  maxWidth: "100%",
  minWidth: 0,
  display: "grid",
  gridTemplateColumns: "1fr",
  gap: 18,
  overflowX: "hidden",
};
