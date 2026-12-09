import { Button, Card, EmptyState } from "@/app/components/ui/primitives";
import ProjectsWorkspace from "./projects/projects-workspace";
import { buildWorkspaceProjectGroups, canCompleteProject, type ProjectStatus } from "./projects/projects-model";
import { showToast } from "@/app/components/ui/toast";
import { ProjectDetail } from "./projects/project-detail";
import type { ProjectBudgetEdit } from "@/lib/tasks/project-edits";
import TasksBulkBar from "./tasks/tasks-bulk-bar";
import TaskDeleteModals from "./tasks/task-delete-modals";
import ResourceManagerModal from "./resources/resource-manager-modal";
import {
  fetchTaskResources,
  type TaskResource,
} from "./resources/resource-api";
import { useTaskSelection } from "./tasks/use-task-selection";
import { useTaskBulkActions } from "./tasks/use-task-bulk-actions";
import { useTaskSingleDelete } from "./tasks/use-task-single-delete";
import { useTaskHighlight } from "./tasks/use-task-highlight";
import ProjectUpdateModal from "./tasks/project-updates/project-update-modal";
import UpgradeModal from "../upgrade-modal";
import { getAiQuotaNotice, type AiQuotaNotice } from "@/lib/ai/usage-summary";
import ProjectUpdateHistoryModal from "./tasks/project-updates/project-update-history-modal";
import { useProjectUpdate } from "./tasks/project-updates/use-project-update";
import { useProjectUpdateHistory } from "./tasks/project-updates/use-project-update-history";
import { ShareLinkPanel } from "./tasks/share-link/share-link-panel";
import { ClientCommunicationHistoryModal } from "./tasks/share-link/client-communication-history-modal";
import { useShareLink } from "./tasks/share-link/use-share-link";
import type { AnalyzeProjectUpdateResult } from "./tasks/project-updates/project-update-types";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  TaskPriorityFilter,
  TaskSortOption,
} from "./task-filters";
import type {
  ClientEntity,
  TaskArchiveView,
  ProjectEntity,
  TaskProjectGroup,
  TaskRow,
} from "./tasks/task-types";
import {
  isArchivedCurrentTask,
  normalizeTask,
} from "./tasks/task-utils";

export type {
  ClientEntity,
  TaskArchiveView,
  TaskGroup,
  TaskRow,
} from "./tasks/task-types";

type TasksViewProps = {
  clientShareEnabled: boolean;
  accountEmail?: string;
  userId: string;
  canExport: boolean;
  isLoadingTasks: boolean;
  tasksError: string;
  tasks: TaskRow[];
  allProjects: TaskProjectGroup[];
  visibleProjects: TaskProjectGroup[];
  visibleTasks: TaskRow[];
  savingTaskIds: Record<number, boolean>;
  deletingTaskIds: Record<number, boolean>;
  archiveView: TaskArchiveView;
  searchTerm: string;
  statusFilter: ProjectStatus | "all";
  priorityFilter: TaskPriorityFilter;
  clientFilter: string;
  sortOption: TaskSortOption;
  statsTasks: TaskRow[];
  highlightedTaskId?: number | null;
  initialProjectId?: string | null;
  initialUpdateId?: string;
  initialMessage?: { id: string; linkId: string; canReply: boolean };
  shareProjectEntry?: string | null;
  onArchiveViewChange: (value: TaskArchiveView) => void;
  onSearchTermChange: (value: string) => void;
  onStatusFilterChange: (value: ProjectStatus | "all") => void;
  onPriorityFilterChange: (value: TaskPriorityFilter) => void;
  onClientFilterChange: (value: string) => void;
  onSortOptionChange: (value: TaskSortOption) => void;
  onExportCsv: () => void;
  onMoveProjectStatus: (projectId: string, status: string) => Promise<void>;
  updateTaskField: (taskId: number, field: string, value: string) => Promise<void>;
  updateProjectField: (
    projectId: string,
    field: string,
    value: string,
    budget?: ProjectBudgetEdit
  ) => Promise<void>;
  addProjectTask: (projectId: string, task: string, deadline: string) => Promise<void>;
  copyTask: (taskId: number) => Promise<void>;
  copyProject: (project: TaskProjectGroup) => Promise<void>;
  archiveTask: (taskId: number) => Promise<void> | void;
  restoreTask: (taskId: number) => Promise<void> | void;
  permanentlyDeleteTask: (taskId: number) => Promise<void>;
  onRefreshTasks: () => Promise<void> | void;
  onProjectUpdateApplied: (
    result: ProjectUpdateAppliedResult
  ) => Promise<void> | void;
};

type ProjectUpdateAppliedResult = {
  focusTaskId?: number | null;
  projectId?: string | null;
  project?: (ProjectEntity & { client?: ClientEntity | null }) | null;
  projectTasks?: unknown[];
  dashboardTasks?: unknown[];
};

type ProjectAction = "archive" | "restore" | "delete";

type PendingProjectAction = {
  projectId: string;
  action: ProjectAction;
};

type ProjectDeleteTarget = {
  projectId: string;
  title: string;
};

export default function TasksView({
  clientShareEnabled,
  accountEmail,
  userId,
  canExport,
  isLoadingTasks,
  tasksError,
  tasks,
  allProjects,
  visibleProjects,
  visibleTasks,
  savingTaskIds,
  deletingTaskIds,
  archiveView,
  searchTerm,
  statusFilter,
  priorityFilter,
  clientFilter,
  sortOption,
  statsTasks,
  highlightedTaskId,
  initialProjectId,
  initialUpdateId,
  initialMessage,
  shareProjectEntry,
  onArchiveViewChange,
  onSearchTermChange,
  onStatusFilterChange,
  onPriorityFilterChange,
  onClientFilterChange,
  onSortOptionChange,
  onExportCsv,
  onMoveProjectStatus,
  updateTaskField,
  updateProjectField,
  addProjectTask,
  copyTask,
  copyProject,
  archiveTask,
  restoreTask,
  permanentlyDeleteTask,
  onRefreshTasks,
  onProjectUpdateApplied,
}: TasksViewProps) {
  const allNormalizedTasks = useMemo(() => tasks.map(normalizeTask), [tasks]);
  const normalizedStatsTasks = useMemo(() => statsTasks.map(normalizeTask), [statsTasks]);
  const archivedProjects = useMemo(() =>
    buildWorkspaceProjectGroups(normalizedStatsTasks.filter(isArchivedCurrentTask), normalizedStatsTasks, true),
  [normalizedStatsTasks]);
  const archivedProjectsCount = archivedProjects.length;
  const [openProjectKey, setOpenProjectKey] = useState<string | null>(() => initialProjectId ? `project::${initialProjectId}` : null);
  const [closedHighlight, setClosedHighlight] = useState<number | null>(null);
  const [activityRevision, setActivityRevision] = useState(0);
  const detailOpener = useRef<HTMLElement | null>(null);
  function matchesDetail(project: TaskProjectGroup) {
    return openProjectKey ? project.key === openProjectKey :
      highlightedTaskId != null && highlightedTaskId !== closedHighlight && project.taskIds.includes(highlightedTaskId);
  }
  const detailProject = allProjects.find(matchesDetail) ?? archivedProjects.find(matchesDetail);
  const highlightGroups = useMemo(() => [...allProjects, ...archivedProjects], [allProjects, archivedProjects]);
  const flatTasks = detailProject?.tasks ?? visibleTasks;
  const detailArchiveView = detailProject?.is_archived || (detailProject && !allProjects.includes(detailProject))
    ? "archived" : archiveView;
  const previousCompletion = useRef(new Map<string, boolean>());

  useEffect(() => {
    const next = new Map<string, boolean>();
    for (const project of allProjects) {
      const id = project.project_id;
      if (!id) continue;
      const canComplete = canCompleteProject(project);
      next.set(id, canComplete);
      if (!canComplete || detailProject?.project_id === id || previousCompletion.current.get(id) !== false) continue;
      showToast("All tasks done — mark project as Done?", "info", {
        id: `complete-project:${id}`,
        description: project.projectTitle,
        action: {
          label: "Mark Done",
          onClick: () => {
            void updateProjectField(id, "status", "Done").then(
              () => showToast("Project marked Done", "success"),
              () => showToast("Could not update the project", "error"),
            );
          },
        },
      });
    }
    previousCompletion.current = next;
  }, [allProjects, detailProject?.project_id, updateProjectField]);

  const { flashTaskId, registerTaskNode } = useTaskHighlight({
    highlightedTaskId,
    groupedTasks: highlightGroups,
  });

  const {
    selectedTaskIds,
    hasSelection,
    allVisibleSelected,
    toggleSelect,
    toggleSelectAllVisible,
    clearSelection,
  } = useTaskSelection({
    visibleTasks: flatTasks,
    archiveView: detailArchiveView,
  });

  const {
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
  } = useTaskBulkActions({
    selectedTaskIds,
    tasks: flatTasks,
    clearSelection,
    refreshTasks: onRefreshTasks,
  });

  const {
    singleDeleteTask,
    isSingleDeleting,
    requestSinglePermanentDelete,
    closeSingleDeleteConfirm,
    confirmSinglePermanentDelete,
  } = useTaskSingleDelete({
    flatTasks,
    allNormalizedTasks,
    normalizedStatsTasks,
    permanentlyDeleteTask,
  });

  const [resourcesProject, setResourcesProject] =
    useState<TaskProjectGroup | null>(null);
  const [projectResourceCounts, setProjectResourceCounts] = useState<
    Record<string, number>
  >({});
  const [pendingProjectAction, setPendingProjectAction] =
    useState<PendingProjectAction | null>(null);
  const [projectDeleteTarget, setProjectDeleteTarget] =
    useState<ProjectDeleteTarget | null>(null);
  const pendingProjectActionRef = useRef<PendingProjectAction | null>(null);

  const [quotaNotice, setQuotaNotice] = useState<AiQuotaNotice | null>(null);
  const projectUpdateState = useProjectUpdate(setQuotaNotice);
  const projectUpdateHistoryState = useProjectUpdateHistory();
  const openUpdateHistory = projectUpdateHistoryState.openHistory;
  const openedUpdate = useRef<string | null>(null);
  const [activityMessageOpen, setActivityMessageOpen] = useState(Boolean(initialMessage));
  useEffect(() => {
    if (!initialUpdateId || !detailProject || detailProject.project_id !== initialProjectId ||
      openedUpdate.current === initialUpdateId) return;
    const frame = requestAnimationFrame(() => {
      openedUpdate.current = initialUpdateId;
      openUpdateHistory(detailProject);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialProjectId, initialUpdateId, detailProject, openUpdateHistory]);
  const shareLink = useShareLink();
  const openedShareEntry = useRef<string | null>(null);
  const openSharePanel = shareLink.openPanel;

  useEffect(() => {
    if (!clientShareEnabled || !shareProjectEntry || detailProject?.project_id !== shareProjectEntry ||
      openedShareEntry.current === shareProjectEntry) return;
    const frame = requestAnimationFrame(() => {
      openedShareEntry.current = shareProjectEntry;
      openSharePanel(detailProject);
    });
    return () => cancelAnimationFrame(frame);
  }, [clientShareEnabled, detailProject, openSharePanel, shareProjectEntry]);

  useEffect(() => {
    if (isLoadingTasks) return;

    let isMounted = true;

    async function loadResourceCounts() {
      try {
        const allResources = await fetchTaskResources({});

        if (!isMounted) return;

        const nextCounts: Record<string, number> = {};

        allResources.forEach((resource) => {
          const projectKey = resource.project_id
            ? `project:${resource.project_id}`
            : resource.task_id
              ? `task:${resource.task_id}`
              : "";

          if (!projectKey) return;

          nextCounts[projectKey] = (nextCounts[projectKey] || 0) + 1;
        });

        setProjectResourceCounts(nextCounts);
      } catch (error) {
        console.error("Failed to load resource counts:", error);
      }
    }

    void loadResourceCounts();

    return () => {
      isMounted = false;
    };
  }, [isLoadingTasks]);

  useEffect(() => {
    resetBulkDeleteConfirm();
    closeSingleDeleteConfirm();
  }, [archiveView, resetBulkDeleteConfirm, closeSingleDeleteConfirm]);

  function openProjectDetails(project: TaskProjectGroup) {
    detailOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenProjectKey(project.key);
    const id = getResolvedProjectId(project);
    if (id) window.history.replaceState(null, "", `/dashboard?view=tasks&projectId=${encodeURIComponent(id)}`);
  }

  function closeProjectDetails() {
    setOpenProjectKey(null);
    setClosedHighlight(highlightedTaskId ?? null);
    window.history.replaceState(null, "", "/dashboard?view=tasks");
    requestAnimationFrame(() => {
      if (detailOpener.current?.isConnected && detailOpener.current !== document.body) detailOpener.current.focus();
      else document.getElementById("projects-title")?.focus();
    });
  }

  function toggleProjectSelection(project: TaskProjectGroup) {
    const allSelected = project.taskIds.every((id) =>
      selectedTaskIds.includes(id)
    );

    project.taskIds.forEach((id) => {
      const isSelected = selectedTaskIds.includes(id);

      if (allSelected && isSelected) {
        toggleSelect(id);
      }

      if (!allSelected && !isSelected) {
        toggleSelect(id);
      }
    });
  }

  async function runProjectAction(
    projectId: string,
    action: ProjectAction
  ) {
    if (pendingProjectActionRef.current) return;

    const pendingAction = { projectId, action };

    pendingProjectActionRef.current = pendingAction;
    setPendingProjectAction(pendingAction);

    try {
      const response = await fetch("/api/projects/bulk-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: action === "delete" ? "soft_delete" : action,
          targets: [{ kind: "project", projectId }],
        }),
      });
      const data = await response.json();

      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || `Project ${action} failed`);
      }

      if (action === "delete") {
        setProjectDeleteTarget(null);
        if (detailProject && getResolvedProjectId(detailProject) === projectId) closeProjectDetails();
      }

      toast.success(
        action === "archive"
          ? "Project archived"
          : action === "restore"
            ? "Project restored"
            : "Project deleted"
      );

      try {
        await onRefreshTasks();
      } catch (refreshError) {
        console.error(
          `Project ${action} succeeded, but task refresh failed:`,
          refreshError
        );
        toast.warning(
          "Action completed successfully, but the task list could not refresh. Please refresh the workspace."
        );
      }
    } catch (error) {
      console.error(`Project ${action} failed:`, error);
      toast.error(
        action === "archive"
          ? "Could not archive this project."
          : action === "restore"
            ? "Could not restore this project."
            : "Could not delete this project."
      );
    } finally {
      pendingProjectActionRef.current = null;
      setPendingProjectAction(null);
    }
  }

  function archiveProject(project: TaskProjectGroup) {
    const projectId = getResolvedProjectId(project);

    if (!projectId) {
      toast.error("Could not find this project.");
      return;
    }

    return runProjectAction(projectId, "archive");
  }

  function restoreProject(project: TaskProjectGroup) {
    const projectId = getResolvedProjectId(project);

    if (!projectId) {
      toast.error("Could not find this project.");
      return;
    }

    return runProjectAction(projectId, "restore");
  }

  function requestProjectDelete(project: TaskProjectGroup) {
    if (pendingProjectActionRef.current) return;

    const projectId = getResolvedProjectId(project);

    if (!projectId) {
      toast.error("Could not find this project.");
      return;
    }

    setProjectDeleteTarget({
      projectId,
      title: project.projectTitle || "This project",
    });
  }

  function closeProjectDeleteConfirm() {
    if (pendingProjectActionRef.current?.action === "delete") return;
    setProjectDeleteTarget(null);
  }

  function confirmProjectDelete() {
    if (!projectDeleteTarget) return;
    void runProjectAction(projectDeleteTarget.projectId, "delete");
  }

  function openProjectResources(project: TaskProjectGroup) {
    const projectId = getResolvedProjectId(project);

    if (!projectId) return;

    setResourcesProject({
      ...project,
      project_id: projectId,
    });
  }

  function openProjectHistory(project: TaskProjectGroup) {
    const projectId = getResolvedProjectId(project);

    if (!projectId) return;

    projectUpdateHistoryState.openHistory({
      ...project,
      project_id: projectId,
    });
  }

  function closeProjectResources() {
    setResourcesProject(null);
  }

  function openShareLinkPanel(project: TaskProjectGroup) {
    shareLink.openPanel(project);
  }

  /**
   * PHASE 6B -- the additive review-orchestration hand-off for "Analyze
   * as client update", called from ShareLinkPanel's own onAnalyzeMessage
   * prop. Deliberately lives HERE, not inside ShareLinkPanel or
   * ClientCommunicationHistoryModal: opening the existing Client Update
   * review experience requires a full TaskProjectGroup (openModal's own
   * signature), which those components never receive -- only this
   * level already holds both `projectUpdateState` (the existing
   * useProjectUpdate() instance -- the SAME modal/state machine every
   * other "Client Update" entry point in this file already uses) and
   * `shareLink.state.project` (the TaskProjectGroup for whichever
   * project the Share Link panel currently has open).
   *
   * No second review modal, no duplicated review state, no duplicated
   * Apply logic: this calls the new Phase 6B owner route, then hands the
   * exact same result shape analyzeTextUpdate/analyzeImageUpdate already
   * produce into the SAME openModal + setAnalysisResult actions those
   * flows already use. The Share Link panel is closed first so the
   * Client Update review modal is the sole focus (matching this
   * codebase's own established one-top-level-dialog-at-a-time rule).
   */
  async function handleAnalyzeShareMessage(
    shareLinkId: string,
    messageId: string,
    fromProject?: TaskProjectGroup,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const project = fromProject ?? shareLink.state.project;

    if (!project) {
      return { ok: false, error: "Text2Task could not find this project. Refresh and try again." };
    }

    try {
      const response = await fetch(
        `/api/share-links/${shareLinkId}/messages/${messageId}/analyze`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": globalThis.crypto.randomUUID(),
          },
          body: JSON.stringify({}),
        }
      );

      const payload = (await response.json().catch(() => null)) as
        | ({ ok: true; state: "ready" } & AnalyzeProjectUpdateResult)
        | { ok: true; state: "in_progress"; projectUpdateId: string }
        | { ok: false; code?: string; error: string; message?: string; upgrade_required?: boolean }
        | null;

      if (!response.ok || !payload?.ok) {
        const message =
          payload && !payload.ok
            ? payload.message || payload.error
            : "Text2Task could not analyze this message. Please try again.";
        if (response.status === 402) setQuotaNotice(getAiQuotaNotice(payload));
        return { ok: false, error: message };
      }

      if (payload.state === "in_progress") {
        // Phase 6B correction (blocker fix) -- a concurrent request
        // already owns this message's analysis reservation. Do not open
        // the review modal with an empty/incomplete result, and do not
        // treat this as a failure requiring another attempt -- surface
        // it via the existing inline-error slot the modal already has.
        return {
          ok: false,
          error: "This message is already being analyzed. Try again in a moment.",
        };
      }

      shareLink.closePanel();
      if (fromProject) setActivityMessageOpen(false);
      projectUpdateState.openModal(project);
      projectUpdateState.setAnalysisResult({
        update: payload.update,
        items: payload.items,
        timelineEvent: payload.timelineEvent,
        analysis: payload.analysis,
      });

      return { ok: true };
    } catch {
      return {
        ok: false,
        error: "Text2Task could not analyze this message. Please try again.",
      };
    }
  }

  function syncOpenProjectResourceCount(resources: TaskResource[]) {
    if (!resourcesProject) return;

    const key = getProjectResourceKey(resourcesProject);

    if (!key) return;

    setProjectResourceCounts((current) => ({
      ...current,
      [key]: resources.length,
    }));
  }

  const archived = archiveView === "archived";
  const resolvedId = detailProject ? getResolvedProjectId(detailProject) ?? "" : "";
  const bulkActions = hasSelection && (
    <TasksBulkBar
      selectedCount={selectedTaskIds.length}
      archiveView={detailArchiveView}
      pendingBulkAction={pendingBulkAction}
      onBulkStatus={handleBulkStatus}
      onBulkArchive={handleBulkArchive}
      onBulkRestore={handleBulkRestore}
      onOpenBulkDeleteConfirm={openBulkDeleteConfirm}
      onClearSelection={clearSelection}
    />
  );

  return (
    <>
      <section className="tt-projects-page">
        <div className="tt-projects-results" hidden={Boolean(detailProject || (openProjectKey && !isLoadingTasks && !tasksError))}>
          {isLoadingTasks || tasksError ? (
            <>
              <h1 className="tt-heading tt-projects-title">Projects</h1>
              <Card><EmptyState
                title={isLoadingTasks ? "Loading projects…" : "Could not load projects"}
                description={isLoadingTasks ? undefined : tasksError}
              /></Card>
            </>
          ) : (
            <ProjectsWorkspace
              userId={userId}
              canExport={canExport}
              archived={archived}
              archivedCount={archivedProjectsCount}
              allProjects={allProjects}
              projects={visibleProjects}
              search={searchTerm}
              status={statusFilter}
              priority={priorityFilter}
              client={clientFilter}
              sort={sortOption}
              selectedTaskIds={selectedTaskIds}
              allSelected={allVisibleSelected}
              busy={Boolean(pendingBulkAction || pendingProjectAction)}
              savingTaskIds={savingTaskIds}
              onScope={(scope) => {
                const nextArchive = scope === "archived";
                if (nextArchive !== archived) onArchiveViewChange(nextArchive ? "archived" : "active");
                onStatusFilterChange(scope === "done" ? "done" : "all");
              }}
              onSearch={onSearchTermChange}
              onStatus={onStatusFilterChange}
              onPriority={onPriorityFilterChange}
              onClient={onClientFilterChange}
              onSort={onSortOptionChange}
              onExport={onExportCsv}
              onOpen={openProjectDetails}
              onSelect={toggleProjectSelection}
              onSelectAll={toggleSelectAllVisible}
              onArchive={archiveProject}
              onRestore={restoreProject}
              onDelete={requestProjectDelete}
              onMove={(project, status) => {
                const id = getResolvedProjectId(project);
                if (id) void onMoveProjectStatus(id, status);
              }}
              bulkActions={detailProject ? null : bulkActions}
            />
          )}
        </div>
        {detailProject && (
          <>
            {bulkActions}
            <ProjectDetail key={detailProject.key}
              project={detailProject}
              projectId={resolvedId || null}
              archived={detailArchiveView === "archived"}
              busy={Boolean(pendingBulkAction || pendingProjectAction || detailProject.taskIds.some((id) => savingTaskIds[id] || deletingTaskIds[id]))}
              resourceCount={projectResourceCounts[getProjectResourceKey(detailProject)] ?? 0}
              shareOpen={shareLink.state.isOpen}
              managedShareLink={shareLink.state.lastLinkRead?.projectId === resolvedId
                ? shareLink.state.lastLinkRead.link
                : undefined}
              activityRevision={activityRevision}
              selectedTaskIds={selectedTaskIds}
              flashTaskId={flashTaskId}
              onTaskNode={(id, node) => registerTaskNode([id], node)}
              onBack={closeProjectDetails}
              onSelectTask={toggleSelect}
              onSelectAll={() => toggleProjectSelection(detailProject)}
              onSaveProject={(field, value, budget) => updateProjectField(resolvedId, field, value, budget)}
              onSaveTask={updateTaskField}
              onAddTask={(title, deadline) => addProjectTask(resolvedId, title, deadline)}
              onCopyTask={copyTask}
              onCopyProject={() => copyProject(detailProject)}
              onArchive={() => archiveProject(detailProject)}
              onRestore={() => restoreProject(detailProject)}
              onDeleteProject={() => requestProjectDelete(detailProject)}
              onDeleteTask={requestSinglePermanentDelete}
              onArchiveTask={archiveTask}
              onRestoreTask={restoreTask}
              onOpenResources={resolvedId ? () => openProjectResources(detailProject) : undefined}
              onOpenShare={clientShareEnabled && resolvedId ? () => openShareLinkPanel(detailProject) : undefined}
              onOpenHistory={resolvedId ? () => openProjectHistory(detailProject) : undefined}
              onAddClientUpdate={resolvedId && detailArchiveView !== "archived"
                ? () => projectUpdateState.openModal(detailProject) : undefined}
            />
          </>
        )}
        {!detailProject && openProjectKey && !isLoadingTasks && !tasksError && (
          <Card>
            <EmptyState title="Project unavailable" description="The project is unavailable in this view."
              action={<Button variant="secondary" onClick={closeProjectDetails}>Back to Projects</Button>} />
          </Card>
        )}
      </section>

      <ResourceManagerModal
        isOpen={Boolean(resourcesProject)}
        projectId={
          resourcesProject ? getResolvedProjectId(resourcesProject) : null
        }
        taskId={null}
        title={
          resourcesProject
            ? `${resourcesProject.clientName} resources`
            : "Project resources"
        }
        subtitle={
          resourcesProject
            ? `Attach links, files, logos, banners, documents, and notes to ${resourcesProject.projectTitle}.`
            : "Attach project context in one place."
        }
        onClose={closeProjectResources}
        onResourcesChanged={syncOpenProjectResourceCount}
      />

      <ProjectUpdateModal
        uiState={projectUpdateState.uiState}
        onClose={projectUpdateState.closeModal}
        onRawInputChange={projectUpdateState.setRawInput}
        onInputMethodChange={projectUpdateState.setInputMethod}
        onAnalyze={projectUpdateState.analyzeCurrentUpdate}
        onImageSelected={projectUpdateState.setSelectedImage}
        onRemoveImage={projectUpdateState.removeSelectedImage}
        onImageError={projectUpdateState.setImageError}
        onToggleSuggestedItem={projectUpdateState.toggleSuggestedItem}
        onUpdateSuggestedItemValue={projectUpdateState.updateSuggestedItemValue}
        onResolveDeadline={projectUpdateState.resolveDeadline}
        onUndo={async () => {
          setActivityRevision((revision) => revision + 1);
          await onRefreshTasks();
        }}
        onShare={clientShareEnabled && projectUpdateState.uiState.modal.project ? () => {
          const project = projectUpdateState.uiState.modal.project;
          if (!project) return;
          projectUpdateState.closeModal();
          openShareLinkPanel(project);
        } : undefined}
        onApply={() => projectUpdateState.applySelectedChanges(async (result) => {
          setActivityRevision((revision) => revision + 1);
          showToast("Client update applied", "success");
          await onProjectUpdateApplied(result);
        })}
      />

      <ProjectUpdateHistoryModal
        state={projectUpdateHistoryState.state}
        initialUpdateId={initialUpdateId}
        onClose={projectUpdateHistoryState.closeHistory}
        onRefresh={projectUpdateHistoryState.refreshHistory}
      />

      {clientShareEnabled && activityMessageOpen && initialMessage && detailProject?.project_id === initialProjectId && detailProject &&
        <ClientCommunicationHistoryModal shareLinkId={initialMessage.linkId} initialMessageId={initialMessage.id}
          canReply={initialMessage.canReply} isHistorical={!initialMessage.canReply}
          onClose={() => setActivityMessageOpen(false)}
          onAnalyzeMessage={(id) => handleAnalyzeShareMessage(initialMessage.linkId, id, detailProject)} />}

      <UpgradeModal
        notice={quotaNotice}
        onClose={() => setQuotaNotice(null)}
      />

      <ShareLinkPanel
        state={shareLink.state}
        accountEmail={accountEmail}
        triggerRef={shareLink.triggerRef}
        onClose={shareLink.closePanel}
        onRetry={shareLink.refresh}
        onCopyLink={() => void shareLink.copyLink()}
        onNativeShare={() => void shareLink.nativeShare()}
        onWhatsApp={(popup) => void shareLink.whatsapp(popup)}
        onEmail={() => void shareLink.emailLink()}
        onShareUpdate={(submission) => void shareLink.shareUpdate(submission)}
        onOpenPreview={() => void shareLink.openPreview()}
        onClosePreview={shareLink.closePreview}
        onRotate={() => void shareLink.rotate()}
        onDisable={() => void shareLink.disable()}
        onReenable={() => void shareLink.reenable()}
        onRevoke={() => void shareLink.revoke()}
        onSaveConfiguration={(request) => void shareLink.saveConfiguration(request)}
        onSetPin={(pin) => void shareLink.setPin(pin)}
        onClearPin={() => void shareLink.clearPin()}
        onSetExpiry={(expiresAt) => void shareLink.setExpiry(expiresAt)}
        onClearExpiry={() => void shareLink.clearExpiry()}
        onRetryResources={() => shareLink.retryResources()}
        onAnalyzeMessage={handleAnalyzeShareMessage}
      />

      <TaskDeleteModals
        singleDeleteTask={singleDeleteTask}
        projectDeleteTarget={projectDeleteTarget}
        showBulkDeleteConfirm={showBulkDeleteConfirm}
        isSingleDeleting={isSingleDeleting}
        isProjectDeleting={pendingProjectAction?.action === "delete"}
        isBulkDeleting={isBulkDeleting}
        onCloseSingleDeleteConfirm={closeSingleDeleteConfirm}
        onConfirmSinglePermanentDelete={confirmSinglePermanentDelete}
        onCloseProjectDeleteConfirm={closeProjectDeleteConfirm}
        onConfirmProjectDelete={confirmProjectDelete}
        onCloseBulkDeleteConfirm={closeBulkDeleteConfirm}
        onConfirmBulkPermanentDelete={confirmBulkPermanentDelete}
      />
    </>
  );
}

function getResolvedProjectId(project: TaskProjectGroup) {
  const directProjectId =
    project.project_id ||
    project.project?.id ||
    project.primaryTask?.project_id ||
    project.primaryTask?.project?.id ||
    project.tasks.find((task) => task.project_id)?.project_id ||
    project.tasks.find((task) => task.project?.id)?.project?.id ||
    "";

  if (directProjectId) return directProjectId;

  return getProjectIdFromKey(project.key);
}

function getProjectIdFromKey(projectKey?: string | null) {
  if (!projectKey) return null;

  const cleaned = String(projectKey).trim();

  if (cleaned.startsWith("project::")) {
    return cleaned.replace("project::", "").trim() || null;
  }

  if (cleaned.startsWith("project:")) {
    return cleaned.replace("project:", "").trim() || null;
  }

  return null;
}

function getProjectResourceKey(project: TaskProjectGroup) {
  const projectId = getResolvedProjectId(project);

  if (projectId) return `project:${projectId}`;

  return "";
}
