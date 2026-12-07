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
import { buildWorkspaceProjectGroups, filterAndSortProjects, formatProjectBudget, type ProjectStatus } from "./dashboard/projects/projects-model";
import type { TaskProjectGroup } from "./dashboard/tasks/task-types";
import { ProjectUpdateError, requestProjectUpdate, useProjectStatusMove } from "./dashboard/projects/use-project-status-move";
import { showToast } from "@/app/components/ui/toast";
import type { ProjectBudgetEdit } from "@/lib/tasks/project-edits";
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
  getDashboardWorkspaceHref,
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
  initialProjectId?: string | null;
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
  initialProjectId = null,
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
  const [projectEntry, setProjectEntry] = useState(initialProjectId);

  const [savingTaskIds, setSavingTaskIds] = useState<Record<number, boolean>>(
    {}
  );
  const [deletingTaskIds, setDeletingTaskIds] = useState<
    Record<number, boolean>
  >({});
  const [isBillingLoading, setIsBillingLoading] = useState(false);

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
    function withPendingStatus(task: TaskRow) {
      const projectId = getTaskProjectId(task);
      const status = pendingProjectStatuses[projectId];
      return status ? { ...task, project: { ...task.project, id: projectId, status } } : task;
    }
    return buildWorkspaceProjectGroups(tasks.map(withPendingStatus), allTasksForStats.map(withPendingStatus), archiveView === "archived");
  }, [activeNav, pendingProjectStatuses, tasks, allTasksForStats, archiveView]);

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
    if (nav !== "tasks" && new URLSearchParams(window.location.search).has("projectId")) {
      window.history.replaceState(null, "", getDashboardWorkspaceHref(nav));
    }
    if (nav !== "tasks") setProjectEntry(null);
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

  async function updateTaskField(taskId: number, field: string, value: string) {
    if (![tasks, allTasksForStats].some((source) => source.some((task) => task.id === taskId && !task.deleted_at))) {
      throw new Error("Task not found.");
    }
    setSavingTaskIds((current) => ({ ...current, [taskId]: true }));
    try {
      const response = await fetch("/api/tasks/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, field, value: value.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the task.");
      const updatedTask = normalizeTaskFromApi(data.task);
      if (updatedTask.id !== taskId) throw new Error("The server did not confirm the task update.");

      function applyTaskUpdate(current: TaskRow[]) {
        const client = updatedTask.client;
        if (client?.id && (field === "email" || field === "phone" || field === "notes")) {
          return current.map((task) => task.client?.id === client.id ? {
            ...task,
            client: { ...task.client, [field]: client[field] },
            ...(field === "email" ? { client_email: client.email } : {}),
            ...(field === "phone" ? { client_phone: client.phone } : {}),
            ...(field === "notes" ? { client_notes: client.notes } : {}),
          } : task);
        }
        return field === "status" ? syncProjectAcrossTaskList(current, updatedTask)
          : replaceTaskInList(current, updatedTask);
      }

      setTasks(applyTaskUpdate);
      setAllTasksForStats(applyTaskUpdate);
    } finally {
      setSavingTaskIds((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
    }
  }

  async function updateProjectField(projectId: string, field: string, value: string, budget?: ProjectBudgetEdit) {
    try {
      const result = await requestProjectUpdate(projectId, field, value, budget);
      const client = result && typeof result === "object" && "client" in result ? result.client : undefined;
      const normalized = normalizeTaskFromApi({ project: result, client });
      if (normalized.project?.id !== projectId) throw new Error("The server did not confirm the project update.");

      const updatedProject = { ...normalized.project, ...(client && normalized.client ? { client: normalized.client } : {}) };
      setTasks((current) => replaceProjectInTaskList(current, projectId, updatedProject));
      setAllTasksForStats((current) => replaceProjectInTaskList(current, projectId, updatedProject));
    } catch (error) {
      if (error instanceof ProjectUpdateError && error.status === 409) {
        await refreshTasks().catch(() => undefined);
      }
      throw error;
    }
  }

  async function addProjectTask(projectId: string, task: string, deadline: string) {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "add_project_task", projectId, task, deadline }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "Could not add the task.");
    try {
      await refreshTasks();
    } catch {
      showToast("Task saved. Refresh Projects to see it.", "error");
    }
  }

  async function copyTask(taskId: number) {
    const task = tasks.find((item) => item.id === taskId) ||
      allTasksForStats.find((item) => item.id === taskId && !item.deleted_at);
    if (!task) {
      toast.error("Task not found", {
        description: "Could not find the task to copy.",
      });
      return;
    }

    const textToCopy = buildTaskCopyText(task);

    try {
      await copyWorkspaceText(textToCopy);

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

  async function copyProject(project: TaskProjectGroup) {
    await copyWorkspaceText([
      project.projectTitle,
      project.clientName,
      project.projectSummary,
      `Budget: ${formatProjectBudget(project)}`,
      ...project.subtasks.map((task) => `- ${task.title} (${task.status})`),
    ].filter(Boolean).join("\n"));
    showToast("Project copied to your clipboard", "success");
  }

  async function copyWorkspaceText(value: string) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const field = document.createElement("textarea");
    field.value = value;
    field.style.position = "fixed";
    field.style.opacity = "0";
    (document.querySelector("dialog[open]") ?? document.body).appendChild(field);
    try {
      field.select();
      if (!document.execCommand("copy")) throw new Error("Could not copy to your clipboard.");
    } finally {
      field.remove();
    }
  }

  async function changeTaskArchive(taskId: number, action: "archive" | "restore" | "delete") {
    const task = tasks.find((item) => item.id === taskId) ||
      allTasksForStats.find((item) => item.id === taskId && !item.deleted_at);
    if (!task) throw new Error("Task not found.");

    setDeletingTaskIds((current) => ({ ...current, [taskId]: true }));
    try {
      const restoring = action === "restore";
      const response = await fetch(restoring ? "/api/tasks/update" : "/api/tasks/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(restoring
          ? { taskId, field: "restore", value: true }
          : { taskId, mode: action === "delete" ? "permanent" : "archive" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the task.");

      const now = new Date().toISOString();
      const updatedTask = restoring && data.task ? normalizeTaskFromApi(data.task) : {
        ...task,
        is_archived: !restoring,
        archived_at: restoring ? null : now,
        deleted_at: action === "delete" ? now : task.deleted_at,
      };
      setAllTasksForStats((current) => upsertTaskInList(current, updatedTask));
      setTasks((current) => action !== "delete" &&
        (archiveView === "all" || (archiveView === "archived") === Boolean(updatedTask.is_archived))
        ? upsertTaskInList(current, updatedTask) : removeTaskFromList(current, taskId));

      try {
        await refreshTasks();
      } catch {
        showToast("Task updated. Refresh Projects to reload the task list.", "error");
      }
    } finally {
      setDeletingTaskIds((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
    }
  }

  async function archiveTask(taskId: number) {
    await changeTaskArchive(taskId, "archive");
    showToast("Task archived", "success");
  }

  async function restoreTask(taskId: number) {
    await changeTaskArchive(taskId, "restore");
    showToast("Task restored", "success");
  }

  function permanentlyDeleteTask(taskId: number) {
    return changeTaskArchive(taskId, "delete");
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
            deletingTaskIds={deletingTaskIds}
            archiveView={archiveView}
            searchTerm={searchTerm}
            statusFilter={statusFilter}
            priorityFilter={priorityFilter}
            clientFilter={clientFilter}
            sortOption={sortOption}
            statsTasks={allTasksForStats}
            highlightedTaskId={highlightedTaskId}
            initialProjectId={projectEntry}
            onArchiveViewChange={handleArchiveViewChange}
            onSearchTermChange={setSearchTerm}
            onStatusFilterChange={setStatusFilter}
            onPriorityFilterChange={setPriorityFilter}
            onClientFilterChange={setClientFilter}
            onSortOptionChange={setSortOption}
            onExportCsv={exportVisibleTasksToCsv}
            onMoveProjectStatus={moveProjectStatus}
            updateTaskField={updateTaskField}
            updateProjectField={updateProjectField}
            addProjectTask={addProjectTask}
            copyTask={copyTask}
            copyProject={copyProject}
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
