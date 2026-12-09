"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Card, EmptyState, ProgressBar, StatusPill } from "@/app/components/ui/primitives";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { Dialog } from "@/app/components/ui/dialog";
import { dismissToast, showToast } from "@/app/components/ui/toast";
import { useTrackProductView } from "@/lib/activity/use-track-product-view.client";
import { parseAmount } from "@/lib/tasks/parse-amount";
import { parseStoredDeadline } from "@/lib/tasks/date-only";
import type { ProjectBudgetEdit } from "@/lib/tasks/project-edits";
import type { TaskProjectGroup, TaskProjectSubtask } from "../tasks/task-types";
import { getSemanticProjectPriorityLabel } from "../tasks/task-utils";
import { canCompleteProject, formatProjectBudget, getProjectBoardStatus, getProjectDeadline, PROJECT_STATUSES } from "./projects-model";
import { ProjectDetailEditor, type ProjectEditorSpec } from "./project-detail-editor";
import {
  formatProjectActivityDate,
  getDeadlineChange,
  getTaskUpdateHints,
  getUndoneProjectUpdateIds,
  useProjectActivity,
  useProjectShareSummary,
} from "./project-detail-data";
import "./project-detail.css";

type Props = {
  project: TaskProjectGroup;
  projectId: string | null;
  archived: boolean;
  busy: boolean;
  resourceCount?: number;
  shareOpen: boolean;
  managedShareLink?: { id: string; state: keyof typeof shareStateLabels } | null;
  activityRevision: number;
  selectedTaskIds: number[];
  flashTaskId: number | null;
  onTaskNode: (taskId: number, node: HTMLLIElement | null) => void;
  onBack: () => void;
  onSelectTask: (taskId: number) => void;
  onSelectAll: () => void;
  onSaveProject: (field: string, value: string, budget?: ProjectBudgetEdit) => Promise<void>;
  onSaveTask: (taskId: number, field: string, value: string) => Promise<void>;
  onAddTask: (title: string, deadline: string) => Promise<void>;
  onArchive: () => Promise<void> | void;
  onRestore: () => Promise<void> | void;
  onDeleteProject: () => void;
  onDeleteTask: (taskId: number) => void;
  onArchiveTask: (taskId: number) => Promise<void> | void;
  onRestoreTask: (taskId: number) => Promise<void> | void;
  onCopyTask: (taskId: number) => Promise<void> | void;
  onCopyProject: () => Promise<void>;
  onOpenResources?: () => void;
  onOpenShare?: () => void;
  onOpenHistory?: () => void;
  onAddClientUpdate?: () => void;
};

type DetailDialog =
  | { kind: "edit"; editor: ProjectEditorSpec }
  | { kind: "task"; task: TaskProjectSubtask }
  | { kind: "project" }
  | { kind: "confirm"; title: string; description: string; action: () => Promise<void> | void };

const priorities = ["Low", "Medium", "High"].map((value) => ({ value, label: value }));
const projectStatuses = [
  ...PROJECT_STATUSES,
  { value: "Review", label: "Review" },
  { value: "Urgent", label: "Urgent" },
];
const taskStatuses = projectStatuses.filter(({ value }) => value !== "Waiting on client");
const shareStateLabels = { active: "Active", disabled: "Disabled", expired: "Expired", draft: "Draft" };

function focusHeading(node: HTMLHeadingElement | null) {
  node?.focus();
}

function statusValue(status: string, options: { value: string }[]) {
  const existing = options.find(({ value }) => value.toLowerCase() === status.trim().toLowerCase());
  return existing?.value ?? PROJECT_STATUSES.find(({ id }) => id === getProjectBoardStatus(status))?.value ?? "New";
}

function EditableValue({ children, label, onClick, disabled, className }: {
  children: ReactNode;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const valueId = useId();
  const actionId = useId();
  if (!onClick) return <span className={className} dir="auto">{children}</span>;
  return (
    <Button variant="text" size="sm" className={`tt-project-value ${className ?? ""}`}
      aria-labelledby={`${valueId} ${actionId}`} aria-haspopup="dialog" onClick={onClick} disabled={disabled}>
      <span id={valueId}>{children}</span>
      <span id={actionId} className="sr-only">Edit {label.toLowerCase()}</span>
    </Button>
  );
}

export function ProjectDetail(props: Props) {
  const { project, projectId, archived, busy, selectedTaskIds } = props;
  const [dialog, setDialog] = useState<DetailDialog | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const activity = useProjectActivity(projectId, props.activityRevision);
  const fallbackShare = useProjectShareSummary(projectId,
    Boolean(props.onOpenShare) && props.managedShareLink === undefined, props.shareOpen);
  const managedLink = props.managedShareLink;
  const share = managedLink === undefined ? fallbackShare : {
    value: managedLink ? { linkId: managedLink.id, state: managedLink.state } : null,
    error: false,
  };
  const events = activity?.value ?? [];
  const { undoneUpdates, taskUpdateEvents } = useMemo(() => {
    const currentEvents = activity?.value ?? [];
    const undoneUpdates = getUndoneProjectUpdateIds(currentEvents);
    return { undoneUpdates, taskUpdateEvents: currentEvents.filter((event) =>
      event.source_update_id && !undoneUpdates.has(event.source_update_id)) };
  }, [activity]);
  const completed = getProjectBoardStatus(project.status) === "done";
  const doneCount = project.subtasks.filter(({ status }) => getProjectBoardStatus(status) === "done").length;
  const deadline = getProjectDeadline(project);
  const projectStatus = getProjectBoardStatus(project.status);
  const summaryText = project.project ? project.project.summary ?? "" : project.projectSummary;
  const allowProjectFields = Boolean(projectId);
  const allowContacts = allowProjectFields || Boolean(project.primaryTask.client?.id);
  const allSelected = project.taskIds.length > 0 && project.taskIds.every((id) => selectedTaskIds.includes(id));
  const toastId = `project-detail:${project.key}`;

  useTrackProductView({
    eventName: "project_details_expanded",
    route: "/dashboard",
    entityType: "project",
    entityId: projectId ?? "",
    active: Boolean(projectId),
  });

  function show(next: DetailDialog | null) {
    if (inFlight.current) return;
    setError("");
    setDialog(next);
  }

  function edit(editor: ProjectEditorSpec) {
    show({ kind: "edit", editor });
  }

  function openExistingAction(action?: () => void) {
    dismissToast(toastId);
    action?.();
  }

  async function save(action: () => Promise<void> | void, success?: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await action();
      setDialog(null);
      if (success) showToast(success, "success", { id: toastId });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not save changes.";
      setError(message);
      showToast(message, "error", { id: toastId });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function editProject(field: string, label: string, value: string, kind: ProjectEditorSpec["kind"] = "text",
    options?: ProjectEditorSpec["options"]) {
    edit({ title: `Edit ${label.toLowerCase()}`, label, kind, value, options, required: field === "title" || field === "client_name",
      onSave: (next) => props.onSaveProject(field, next) });
  }

  function editBudget() {
    const saved = project.project;
    const parsed = parseAmount(saved?.amount ?? project.amount);
    const amount = saved?.amount_value ?? parsed.amountValue;
    const currency = saved?.currency_code ?? parsed.currencyCode;
    const expected = { amount: saved?.amount ?? null, amountValue: saved?.amount_value ?? null, currencyCode: saved?.currency_code ?? null };
    edit({ title: "Edit budget", label: "Amount", kind: "budget", value: amount === null ? "" : String(amount),
      currency: currency ?? "", onSave: (next, code) => props.onSaveProject("amount", next, { currencyCode: code || null, expected }) });
  }

  function editTask(task: TaskProjectSubtask, field: string, label: string, kind: ProjectEditorSpec["kind"], value: string,
    options?: ProjectEditorSpec["options"]) {
    edit({ title: `Edit ${label.toLowerCase()}`, label, kind, value, options, required: field === "task",
      onSave: (next) => props.onSaveTask(task.id, field, next) });
  }

  function contactRow(field: "phone" | "email" | "notes", label: string, value?: string | null) {
    const kind = field === "phone" ? "tel" : field === "notes" ? "textarea" : "email";
    const task = project.tasks.find(({ client }) => client?.id && (!project.project?.client_id || client.id === project.project.client_id));
    return (
      <div>
        <dt>{label}</dt>
        <dd><EditableValue label={label} disabled={busy} onClick={allowContacts && (task || project.project?.client_id)
          ? () => edit({ title: `Edit ${label.toLowerCase()}`, label, kind, value: value ?? "",
            onSave: (next) => task ? props.onSaveTask(task.id, field, next) : props.onSaveProject(field, next) })
          : undefined}>{value || `Add ${label.toLowerCase()}`}</EditableValue></dd>
      </div>
    );
  }

  const dialogTitle = dialog?.kind === "edit" ? dialog.editor.title
    : dialog?.kind === "confirm" ? dialog.title : dialog?.kind === "task" ? "Task actions" : "Project actions";

  return (
    <section className="tt-project-detail" aria-label="Project details">
      <div className="tt-project-detail-crumb">
        <Button variant="text" size="sm" onClick={props.onBack}>‹ Back to Projects</Button>
        <span aria-hidden="true">/</span><bdi dir="auto">{project.clientName}</bdi>
      </div>
      <header className="tt-project-detail-header">
        <div className="tt-project-detail-heading">
          <h1 className="tt-heading tt-focus" dir="auto" aria-label={project.projectTitle} tabIndex={-1} ref={focusHeading}>
            <EditableValue label="Project title" className="tt-project-title-value" disabled={busy}
              onClick={allowProjectFields ? () => editProject("title", "Project title", project.projectTitle) : undefined}>
              {project.projectTitle}
            </EditableValue>
          </h1>
          <div className="tt-project-detail-meta">
            <span className="tt-project-detail-client">
              <ClientAvatar name={project.clientName} clientId={project.project?.client_id || project.primaryTask.client?.id} />
              <EditableValue label="Client name" disabled={busy}
                onClick={allowProjectFields ? () => editProject("client_name", "Client name", project.clientName) : undefined}>
                {project.clientName}
              </EditableValue>
            </span>
            <EditableValue label="Project status" disabled={busy}
              onClick={allowProjectFields && !archived ? () => editProject("status", "Project status",
                statusValue(project.status, projectStatuses), "select", projectStatuses) : undefined}>
              <StatusPill status={projectStatus} label={projectStatuses.find(({ value }) => value === statusValue(project.status, projectStatuses))?.label} />
              {archived && <span className="tt-project-detail-meta-text">Archived</span>}
            </EditableValue>
            <EditableValue label="Project deadline" disabled={busy}
              onClick={allowProjectFields ? () => editProject("deadline", "Project deadline", parseStoredDeadline(deadline) ?? "", "date") : undefined}>
              <DeadlineBadge deadline={deadline} completed={completed} showCalendarDate />
            </EditableValue>
            <EditableValue label="Budget" onClick={allowProjectFields ? editBudget : undefined} disabled={busy}>
              <span className="tt-project-detail-meta-text">Budget </span><bdi>{formatProjectBudget(project)}</bdi>
            </EditableValue>
          </div>
        </div>
        <div className="tt-project-detail-actions">
          {props.onOpenShare && share?.value?.linkId && <Button variant="secondary" onClick={() => openExistingAction(props.onOpenShare)}>Share with client</Button>}
          {props.onAddClientUpdate && <Button disabled={busy} onClick={() => openExistingAction(props.onAddClientUpdate)}>Add client update</Button>}
          <Button variant="secondary" aria-label="More project actions" aria-haspopup="dialog"
            onClick={() => show({ kind: "project" })}>⋯</Button>
        </div>
      </header>

      <div className="tt-project-detail-grid">
        <div className="tt-project-detail-column">
          <Card className="tt-project-detail-tasks">
            <section aria-labelledby="project-tasks-heading">
              <header className="tt-project-panel-head">
                <h2 className="tt-heading" id="project-tasks-heading">Tasks</h2>
                <div className="tt-project-detail-progress">
                  <span>{doneCount}/{project.subtaskCount} tasks</span>
                  <ProgressBar label={`${doneCount} of ${project.subtaskCount} tasks completed`} value={doneCount}
                    max={project.subtaskCount} showValue={false} />
                </div>
                {project.taskIds.length > 0 && (
                  <Button variant="text" size="sm" disabled={busy} aria-pressed={allSelected} onClick={props.onSelectAll}>
                    {allSelected ? "Clear task selection" : "Select all tasks"}
                  </Button>
                )}
              </header>
              {!archived && projectId && canCompleteProject(project) && (
                <div className="tt-project-completion">
                  <p role="status">All tasks done — mark project as Done?</p>
                  <Button variant="secondary" size="sm" disabled={busy || saving}
                    onClick={() => void save(() => props.onSaveProject("status", "Done"), "Project marked Done")}>
                    Mark project Done
                  </Button>
                </div>
              )}
              {project.subtasks.length ? (
                <ul className="tt-project-detail-task-list">
                  {project.subtasks.map((task) => {
                    const status = getProjectBoardStatus(task.status);
                    const isDone = status === "done";
                    const taskDeadline = task.deadline_date || task.deadline_original_text || task.deadline || null;
                    const selected = selectedTaskIds.includes(task.id);
                    const hint = getTaskUpdateHints(task.id, taskUpdateEvents);
                    return (
                      <li key={task.id} className="tt-project-detail-task" data-done={isDone}
                        data-highlighted={props.flashTaskId === task.id || undefined}
                        data-selected={selected || undefined} ref={(node) => props.onTaskNode(task.id, node)}>
                        <input type="checkbox" className="tt-focus tt-project-checkbox" checked={isDone}
                          disabled={archived || busy || saving}
                          aria-label={`Mark ${task.title} ${isDone ? "in progress" : "done"}`}
                          onChange={(event) => {
                            const next = event.currentTarget.checked ? "Done" : "In Progress";
                            void save(() => props.onSaveTask(task.id, "status", next), "Task updated");
                          }} />
                        <div className="tt-project-detail-task-copy">
                          <span dir="auto" className="tt-project-detail-task-title">{task.title}</span>
                          {hint.fromClientUpdate && <span className="tt-project-provenance">From client update</span>}
                          {hint.deadlineChange && <span className="tt-project-detail-meta-text">{hint.deadlineChange}</span>}
                        </div>
                        <div className="tt-project-detail-task-meta">
                          <DeadlineBadge deadline={taskDeadline} completed={isDone && taskDeadline !== null}
                            emptyLabel="No date" showCalendarDate />
                          <StatusPill status={status} label={taskStatuses.find(({ value }) => value === statusValue(task.status, taskStatuses))?.label} />
                        </div>
                        <Button variant="text" size="sm" aria-label={`More actions for ${task.title}`} aria-haspopup="dialog"
                          onClick={() => show({ kind: "task", task })}>⋯</Button>
                      </li>
                    );
                  })}
                </ul>
              ) : <EmptyState title="No tasks yet" />}
              {!archived && projectId && (
                <div className="tt-project-detail-add">
                  <Button variant="text" disabled={busy} aria-haspopup="dialog"
                    onClick={() => edit({ title: "Add a task", label: "Task title", kind: "add-task", value: "", required: true, onSave: props.onAddTask })}>
                    + Add a task
                  </Button>
                </div>
              )}
            </section>
          </Card>

          <Card className="tt-project-detail-card" interactive={Boolean(props.onOpenHistory)}>
            <header className="tt-project-panel-head">
              <h2 className="tt-heading">Recent activity</h2>
              {props.onOpenHistory && <Button variant="text" size="sm" className="tt-surface-target" onClick={() => openExistingAction(props.onOpenHistory)}>Full history</Button>}
            </header>
            {events.length > 0 ? (
              <ul className="tt-project-activity">
                {events.slice(0, 5).map((event) => {
                  const wasUndone = event.source_update_id && undoneUpdates.has(event.source_update_id);
                  const deadlineChange = wasUndone ? null : getDeadlineChange(event);
                  return <li key={event.id}>
                    <div><strong dir="auto">{event.event_title}</strong>
                      <time dateTime={event.created_at}>{formatProjectActivityDate(event.created_at)}</time></div>
                    {event.event_summary && <p dir="auto">{event.event_summary}</p>}
                    {deadlineChange && <p>{deadlineChange}</p>}
                  </li>;
                })}
              </ul>
            ) : project.created_at && !activity?.error ? (
              <ul className="tt-project-activity">
                <li><div><strong>Project created</strong>
                  <time dateTime={project.created_at}>{formatProjectActivityDate(project.created_at)}</time></div></li>
              </ul>
            ) : <EmptyState title={activity?.error ? "Activity unavailable" : projectId && !activity ? "Loading activity…" : "No activity yet"} />}
          </Card>
        </div>

        <aside className="tt-project-detail-column" aria-label="Project information">
          <Card className="tt-project-detail-card">
            <h2 className="tt-heading">Details</h2>
            <dl className="tt-project-detail-fields">
              <div><dt>Priority</dt><dd>
                <EditableValue label="Priority" disabled={busy} onClick={allowProjectFields && !archived
                  ? () => editProject("priority", "Priority", priorities.some(({ value }) => value === project.priority) ? project.priority : "Medium", "select", priorities)
                  : undefined}>{getSemanticProjectPriorityLabel({ priority: project.priority, prioritySource: project.priority_source })}</EditableValue>
              </dd></div>
              <div><dt>Contact</dt><dd>
                <EditableValue label="Contact" disabled={busy} onClick={allowProjectFields
                  ? () => editProject("contact_name", "Contact", project.contactName ?? "")
                  : undefined}>{project.contactName || "Add contact"}</EditableValue>
              </dd></div>
              {contactRow("email", "Email", project.client_email)}
              {contactRow("phone", "Phone", project.client_phone)}
              {contactRow("notes", "Notes", project.client_notes)}
              <div><dt>Summary</dt><dd>
                <EditableValue label="Summary" disabled={busy} onClick={allowProjectFields
                  ? () => editProject("summary", "Summary", summaryText, "textarea")
                  : undefined}>{summaryText || (allowProjectFields ? "Add summary" : "No summary")}</EditableValue>
              </dd></div>
            </dl>
          </Card>
          <Card className="tt-project-detail-card" interactive={Boolean(props.onOpenResources)}>
            <h2 className="tt-heading">Files &amp; links</h2>
            <p className="tt-project-detail-meta-text">{props.resourceCount === undefined ? "Resources" :
              `${props.resourceCount} ${props.resourceCount === 1 ? "item" : "items"}`}</p>
            {props.onOpenResources && <Button variant="secondary" size="sm" className="tt-surface-target" onClick={() => openExistingAction(props.onOpenResources)}>Open resources</Button>}
          </Card>
          {props.onOpenShare && (
            <Card className="tt-project-detail-card" interactive>
              <h2 className="tt-heading">Client link</h2>
              <p className="tt-project-detail-meta-text">{share?.error ? "Link status unavailable" : !share ? "Loading link status…" :
                share.value?.state ? shareStateLabels[share.value.state] : "No link created"}</p>
              <Button variant="secondary" size="sm" className="tt-surface-target" onClick={() => openExistingAction(props.onOpenShare)}>
                {share?.value?.linkId ? "Manage client link" : "Share with client"}
              </Button>
            </Card>
          )}
        </aside>
      </div>

      <Dialog open={Boolean(dialog)} title={dialogTitle} onClose={() => show(null)}>
        {dialog?.kind === "edit" && <ProjectDetailEditor key={dialog.editor.title} editor={dialog.editor} busy={saving}
          error={error} onCancel={() => show(null)} onSave={(value, other) => void save(() => dialog.editor.onSave(value, other), "Saved")} />}
        {dialog?.kind === "confirm" && (
          <div className="tt-project-panel-form">
            <p dir="auto">{dialog.description}</p>
            {error && <p role="alert" className="tt-project-panel-error">{error}</p>}
            <div className="tt-project-action-buttons">
              <Button variant="secondary" disabled={saving} onClick={() => show(null)}>Cancel</Button>
              <Button variant="secondary" loading={saving} onClick={() => void save(dialog.action)}>{dialog.title}</Button>
            </div>
          </div>
        )}
        {dialog?.kind === "project" && (
          <div className="tt-project-panel-form">
            <Button variant="secondary" onClick={() => show({ kind: "confirm", title: "Copy project",
              description: "Copy the project details and task list to your clipboard.", action: props.onCopyProject })}>Copy project</Button>
            {projectId && <Button variant="secondary" disabled={busy}
              onClick={() => show({ kind: "confirm", title: archived ? "Restore project" : "Archive project",
                description: archived ? "Return this project to Active Projects." : "Move this project and its tasks to the archive.",
                action: archived ? props.onRestore : props.onArchive })}>{archived ? "Restore project" : "Archive project"}</Button>}
            {projectId && <Button variant="danger" disabled={busy}
              onClick={() => { show(null); props.onDeleteProject(); }}>Delete project</Button>}
          </div>
        )}
        {dialog?.kind === "task" && (
          <div className="tt-project-panel-form">
            <strong dir="auto">{dialog.task.title}</strong>
            {!archived && <>
              <Button variant="secondary" onClick={() => editTask(dialog.task, "task", "Task title", "text", dialog.task.title)}>Edit task</Button>
              <Button variant="secondary" onClick={() => editTask(dialog.task, "deadline", "Task due date", "date",
                parseStoredDeadline(dialog.task.deadline_date ?? dialog.task.deadline_original_text ?? dialog.task.deadline) ?? "")}>Change date</Button>
              <Button variant="secondary" onClick={() => editTask(dialog.task, "status", "Task status", "select",
                statusValue(dialog.task.status, taskStatuses), taskStatuses)}>Move status</Button>
            </>}
            <Button variant="secondary" onClick={() => { props.onSelectTask(dialog.task.id); show(null); }}>
              {selectedTaskIds.includes(dialog.task.id) ? "Deselect task" : "Select task for bulk actions"}
            </Button>
            <Button variant="secondary" onClick={() => { void props.onCopyTask(dialog.task.id); show(null); }}>Copy task</Button>
            <Button variant="secondary" onClick={() => show({ kind: "confirm", title: archived ? "Restore task" : "Archive task",
              description: archived ? "Return this task to active work." : "Move this task to the archive.",
              action: () => archived ? props.onRestoreTask(dialog.task.id) : props.onArchiveTask(dialog.task.id) })}>
              {archived ? "Restore task" : "Archive task"}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => { props.onDeleteTask(dialog.task.id); show(null); }}>Delete task</Button>
          </div>
        )}
      </Dialog>
    </section>
  );
}
