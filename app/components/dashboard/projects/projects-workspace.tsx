"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Button, Card, EmptyState, Input, ProgressBar, Select, StatusPill } from "@/app/components/ui/primitives";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Dialog } from "@/app/components/ui/dialog";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { dateOnlyToLocalDate, parseDateOnly, todayDateOnly, type DateOnly } from "@/lib/tasks/date-only";
import type { TaskPriorityFilter, TaskSortOption } from "../task-filters";
import type { TaskProjectGroup } from "../tasks/task-types";
import {
  formatProjectBudget, formatProjectBudgetTotals, getProjectBoardStatus, getProjectClientKey, groupProjectsByDeadline,
  PROJECT_STATUSES, type ProjectStatus, type ProjectStatusValue,
} from "./projects-model";
import "./projects.css";

type View = "list" | "board";
type Scope = "active" | "done" | "archived";
const DRAG_TYPE = "application/x-text2task-project";
const listDate = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

const sortOptions = [
  ["deadline-asc", "Deadline"], ["deadline-desc", "Deadline, latest first"],
  ["created-desc", "Newest first"], ["created-asc", "Oldest first"],
  ["client-asc", "Client A–Z"], ["client-desc", "Client Z–A"],
  ["task-asc", "Project A–Z"], ["task-desc", "Project Z–A"],
] as const;
const priorities = [
  ["all", "+ Priority"], ["low", "Low"], ["medium", "Medium"], ["high", "High"],
] as const;

type WorkspaceProps = {
  userId: string;
  canExport: boolean;
  archived: boolean;
  archivedCount: number;
  allProjects: TaskProjectGroup[];
  projects: TaskProjectGroup[];
  search: string;
  status: ProjectStatus | "all";
  priority: TaskPriorityFilter;
  client: string;
  sort: TaskSortOption;
  selectedTaskIds: number[];
  allSelected: boolean;
  busy: boolean;
  savingTaskIds: Record<number, boolean>;
  onScope: (scope: Scope) => void;
  onSearch: (value: string) => void;
  onStatus: (value: ProjectStatus | "all") => void;
  onPriority: (value: TaskPriorityFilter) => void;
  onClient: (value: string) => void;
  onSort: (value: TaskSortOption) => void;
  onExport: () => void;
  onOpen: (project: TaskProjectGroup) => void;
  onSelect: (project: TaskProjectGroup) => void;
  onSelectAll: () => void;
  onArchive: (project: TaskProjectGroup) => void;
  onRestore: (project: TaskProjectGroup) => void;
  onDelete: (project: TaskProjectGroup) => void;
  onMove: (project: TaskProjectGroup, status: ProjectStatusValue) => void;
  bulkActions?: ReactNode;
};

function getSavedView(key: string): View {
  try {
    return window.localStorage.getItem(key) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export default function ProjectsWorkspace(props: WorkspaceProps) {
  const preferenceKey = `text2task:projects-view:${props.userId}`;
  const [view, setView] = useState(() => getSavedView(preferenceKey));
  const [actionKey, setActionKey] = useState<string | null>(null);
  const [dropColumn, setDropColumn] = useState<ProjectStatus | null>(null);
  const boardRegion = useRef<HTMLDivElement>(null);
  const boardToggle = useRef<HTMLButtonElement>(null);
  const { projects, allProjects, archived, selectedTaskIds, onOpen, onSelect } = props;
  const selection = new Set(selectedTaskIds);
  const today = todayDateOnly();
  const actionProject = projects.find((project) => project.key === actionKey);
  const scope: Scope = archived ? "archived" : props.status === "done" ? "done" : "active";
  const doneCount = allProjects.filter(({ status }) => getProjectBoardStatus(status) === "done").length;
  const budgetTotals = view === "list" ? formatProjectBudgetTotals(projects) : [];
  const listScope = scope === "done" ? "completed " : archived ? "archived " : "";
  const clients = Array.from(new Map(allProjects.map((project) => [
    getProjectClientKey(project), project.clientName,
  ]))).sort((a, b) => a[1].localeCompare(b[1]));
  const scopes: { key: Scope; label: string; count?: number }[] = [
    { key: "active", label: "Active", count: archived ? undefined : allProjects.length },
    { key: "done", label: "Done", count: archived ? undefined : doneCount },
    { key: "archived", label: "Archived", count: props.archivedCount },
  ];

  function changeView(next: View) {
    setView(next);
    try {
      window.localStorage.setItem(preferenceKey, next);
    } catch {
      // The view remains usable when browser storage is blocked.
    }
  }

  function actions(project: TaskProjectGroup) {
    return (
      <Button variant="text" size="sm" className="tt-project-overflow"
        aria-label={`More actions for ${project.projectTitle}`}
        aria-haspopup="dialog" onClick={() => setActionKey(project.key)}>
        ⋯
      </Button>
    );
  }

  function selectionControl(project: TaskProjectGroup) {
    const selected = project.taskIds.filter((id) => selection.has(id)).length;
    return (
      <input type="checkbox" className="tt-focus tt-project-checkbox"
        aria-label={`Select ${project.projectTitle}`}
        checked={selected > 0 && selected === project.taskIds.length}
        ref={(input) => { if (input) input.indeterminate = selected > 0 && selected < project.taskIds.length; }}
        disabled={props.busy || !project.taskIds.length} onChange={() => onSelect(project)}
      />
    );
  }

  function move(project: TaskProjectGroup, destination: (typeof PROJECT_STATUSES)[number]) {
    if (archived || props.busy || !project.project_id || props.savingTaskIds[project.primaryTask.id]) return;
    if (getProjectBoardStatus(project.status) !== destination.id) props.onMove(project, destination.value);
  }

  function openFromRow(event: MouseEvent, project: TaskProjectGroup) {
    if (event.target instanceof Element && !event.target.closest("button, input, a")) onOpen(project);
  }

  return (
    <>
      <header className="tt-projects-header">
        <div className="tt-projects-heading-group">
          <h1 id="projects-title" tabIndex={-1} className="tt-heading">Projects</h1>
          <div role="group" aria-label="Project scope" className="tt-projects-segment">
            {scopes.map(({ key, label, count }) => (
              <Button key={key} variant="text" size="sm" aria-pressed={scope === key} onClick={() => props.onScope(key)}>
                {label}{count === undefined ? "" : ` · ${count}`}
              </Button>
            ))}
          </div>
        </div>
        <div className="tt-projects-header-actions">
          <div role="group" aria-label="Project view" className="tt-projects-segment">
            <Button variant="text" size="sm" aria-pressed={view === "list"} onClick={() => changeView("list")}>List</Button>
            <Button ref={boardToggle} variant="text" size="sm" aria-pressed={view === "board"} onClick={() => changeView("board")}>Board</Button>
          </div>
          {props.canExport && <Button variant="secondary" onClick={props.onExport}>Export CSV</Button>}
        </div>
      </header>

      <div className="tt-projects-filters" role="group" aria-label="Filter projects">
        <div className="tt-project-search">
          <Input label="Search" type="search" placeholder="Search project, client or task"
            value={props.search} onChange={(event) => props.onSearch(event.target.value)} />
        </div>
        <Select label="Status" value={props.status} onChange={(event) => {
          const value = event.target.value;
          props.onStatus(PROJECT_STATUSES.find((status) => status.id === value)?.id ?? "all");
        }}>
          <option value="all">+ Status</option>
          {PROJECT_STATUSES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </Select>
        <Select label="Client" value={props.client} onChange={(event) => props.onClient(event.target.value)}>
          <option value="">+ Client</option>
          {clients.map(([key, name]) => <option key={key} value={key} dir="auto">{name}</option>)}
        </Select>
        <Select label="Priority" value={props.priority} onChange={(event) => {
          const value = event.target.value;
          props.onPriority(priorities.find(([key]) => key === value)?.[0] ?? "all");
        }}>
          {priorities.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </Select>
        <div className="tt-project-sort">
          <Select label="Sort" value={props.sort} onChange={(event) => {
            const value = event.target.value;
            props.onSort(sortOptions.find(([key]) => key === value)?.[0] ?? "deadline-asc");
          }}>
            {sortOptions.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </Select>
        </div>
      </div>

      {props.bulkActions}
      {!projects.length ? (
        <Card>
          <EmptyState
            title={allProjects.length ? "No matching projects" : archived ? "Archive is empty" : "No projects yet"}
            description={allProjects.length
              ? "Try a different search or change your filters."
              : archived ? "Archived projects will appear here." : "Start a project from a new request."}
          />
        </Card>
      ) : view === "list" ? (
        <>
          <Card className="tt-projects-list">
            <div className="tt-project-row tt-project-list-header">
              <input type="checkbox" className="tt-focus tt-project-checkbox" aria-label="Select all visible projects"
                checked={props.allSelected} disabled={props.busy} onChange={props.onSelectAll} />
              <span>Project</span><span>Status</span><span>Deadline</span><span>Progress</span><span>Budget</span>
            </div>
            {groupProjectsByDeadline(projects, today).map((group) => (
              <section key={group.id} aria-label={group.label}>
                <h2 className="tt-project-group" data-urgency={group.id}>{group.label} · {group.projects.length}</h2>
                <ul>
                  {group.projects.map((project) => (
                    <li className="tt-project-row tt-project-list-item" key={project.key} onClick={(event) => openFromRow(event, project)}>
                      {selectionControl(project)}
                      <ProjectIdentity project={project} onOpen={onOpen} />
                      <div className="tt-project-status"><StatusPill status={getProjectBoardStatus(project.status)} /></div>
                      <div className="tt-project-deadline"><ProjectDeadline project={project} today={today} showDate /></div>
                      <div className="tt-project-progress-cell"><ProjectProgress project={project} /></div>
                      <bdi className="tt-project-budget">{formatProjectBudget(project)}</bdi>
                      {actions(project)}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </Card>
          <p className="tt-projects-hint">
            {projects.length} {listScope}{projects.length === 1 ? "project" : "projects"}
            {budgetTotals.length > 0 && <> · <bdi>{budgetTotals.join(" · ")}</bdi> total</>}
          </p>
        </>
      ) : (
        <>
          <div className="tt-project-board-select">
            <label><input type="checkbox" className="tt-focus tt-project-checkbox" checked={props.allSelected}
              disabled={props.busy} onChange={props.onSelectAll} /> Select all visible projects</label>
          </div>
          <div ref={boardRegion} className="tt-project-board-scroll tt-focus" role="region" aria-label="Projects board" tabIndex={0}>
            <div className="tt-project-board">
              {PROJECT_STATUSES.map((destination) => {
                const column = projects.filter((project) => getProjectBoardStatus(project.status) === destination.id);
                return (
                  <section key={destination.id} className="tt-project-column" aria-label={destination.label}
                    data-drop-target={dropColumn === destination.id || undefined}
                    onDragOver={(event) => {
                      if (archived || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDropColumn(destination.id);
                    }}
                    onDragLeave={(event) => {
                      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                        setDropColumn((current) => current === destination.id ? null : current);
                      }
                    }}
                    onDrop={(event) => {
                      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                      event.preventDefault();
                      setDropColumn(null);
                      const project = projects.find(({ key }) => key === event.dataTransfer.getData(DRAG_TYPE));
                      if (project) move(project, destination);
                    }}>
                    <h2><StatusPill status={destination.id} /><span>{column.length}</span></h2>
                    {column.map((project) => {
                      const canDrag = !archived && !props.busy && Boolean(project.project_id) && !props.savingTaskIds[project.primaryTask.id];
                      const deadline = parseDateOnly(project.deadline_date);
                      return (
                        <Card key={project.key} className="tt-project-board-card"
                          data-overdue={Boolean(destination.id !== "done" && deadline && deadline < today) || undefined}
                          draggable={canDrag}
                          onClick={(event) => openFromRow(event, project)}
                          onDragStart={(event) => {
                            if (!canDrag) { event.preventDefault(); return; }
                            event.dataTransfer.setData(DRAG_TYPE, project.key);
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => setDropColumn(null)}>
                          <div className="tt-project-card-heading">
                            {selectionControl(project)}
                            <ProjectIdentity project={project} onOpen={onOpen} />
                            {actions(project)}
                          </div>
                          <ProjectProgress project={project} />
                          <div className="tt-project-card-footer">
                            <ProjectDeadline project={project} today={today} />
                            <bdi>{formatProjectBudget(project)}</bdi>
                          </div>
                        </Card>
                      );
                    })}
                    {destination.id === "done" && !archived && doneCount > 0 && (
                      <Button variant="text" size="sm" className="tt-project-view-done" onClick={() => {
                        props.onScope("done");
                        changeView("list");
                      }}>View all {doneCount} done</Button>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
          {!archived && <p className="tt-projects-hint">Drag a card or use Move to… in its actions to change status.</p>}
        </>
      )}

      <Dialog open={Boolean(actionProject)} title="Project actions" onClose={() => setActionKey(null)}>
        {actionProject && (
          <div className="tt-project-actions-dialog">
            <strong dir="auto">{actionProject.projectTitle}</strong>
            <Button variant="secondary" onClick={() => { setActionKey(null); onOpen(actionProject); }}>Open</Button>
            {!archived && view === "board" && actionProject.project_id && (
              <fieldset>
                <legend>Move to…</legend>
                {PROJECT_STATUSES.filter(({ id }) => id !== getProjectBoardStatus(actionProject.status))
                  .map((destination) => (
                    <Button key={destination.id} variant="secondary" disabled={Boolean(props.savingTaskIds[actionProject.primaryTask.id])}
                      onClick={() => {
                        setActionKey(null);
                        move(actionProject, destination);
                        requestAnimationFrame(() => (boardRegion.current ?? boardToggle.current)?.focus({ preventScroll: true }));
                      }}>
                      {destination.label}
                    </Button>
                  ))}
              </fieldset>
            )}
            {actionProject.project_id && (
              <div className="tt-project-action-buttons">
                <Button variant="secondary" disabled={props.busy} onClick={() => {
                  setActionKey(null);
                  if (archived) props.onRestore(actionProject);
                  else props.onArchive(actionProject);
                }}>{archived ? "Restore" : "Archive"}</Button>
                <Button variant="danger" disabled={props.busy}
                  onClick={() => { setActionKey(null); props.onDelete(actionProject); }}>Delete project</Button>
              </div>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

function ProjectIdentity({ project, onOpen }: { project: TaskProjectGroup; onOpen: WorkspaceProps["onOpen"] }) {
  return (
    <div className="tt-project-identity">
      <ClientAvatar name={project.clientName} clientId={project.project?.client_id || project.primaryTask.client?.id} />
      <div className="tt-project-identity-copy">
        <Button variant="text" size="sm" className="tt-project-name"
          aria-label={`Open ${project.projectTitle}`} onClick={() => onOpen(project)}>
          {project.projectTitle}
        </Button>
        <p className="tt-project-client-name"><bdi dir="auto">{project.clientName}</bdi></p>
      </div>
    </div>
  );
}

function ProjectDeadline({ project, today, showDate }: { project: TaskProjectGroup; today: DateOnly; showDate?: boolean }) {
  const completed = getProjectBoardStatus(project.status) === "done";
  const date = showDate && !completed ? parseDateOnly(project.deadline_date) : null;
  return (
    <>
      <DeadlineBadge deadline={project.deadline_date || project.deadline_original_text || project.deadline || null}
        today={today} completed={completed} />
      {date && <span className="tt-project-calendar-date">{listDate.format(dateOnlyToLocalDate(date))}</span>}
    </>
  );
}

function ProjectProgress({ project }: { project: TaskProjectGroup }) {
  const { completedSubtaskCount, subtaskCount } = project;
  return (
    <div className="tt-project-progress">
      <ProgressBar value={completedSubtaskCount} max={subtaskCount}
        label={`${completedSubtaskCount} of ${subtaskCount} tasks completed`} showValue={false} />
      <span aria-hidden="true">{completedSubtaskCount}/{subtaskCount} tasks</span>
    </div>
  );
}
