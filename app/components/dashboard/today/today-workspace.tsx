"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, Input, ProgressBar, Select, StatusPill } from "@/app/components/ui/primitives";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { Dialog } from "@/app/components/ui/dialog";
import { showToast } from "@/app/components/ui/toast";
import { getDashboardWorkspaceHref, getProjectPageHref } from "@/lib/dashboard/workspace-navigation";
import { todayDataSchema, type TodayData } from "@/lib/dashboard/today-data";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { formatCalendarDate, todayDateOnly } from "@/lib/tasks/date-only";
import type { TaskRow } from "../tasks/task-types";
import { getUserDisplayName } from "../overview-v3/dashboard-overview-utils";
import { getProjectBoardStatus } from "../projects/projects-model";
import { buildTodaySummary, getTaskDueLabel } from "./today-model";
import { activityIcon, activityTime, AnimatedCount, TodayIcon } from "./today-presentation";
import "./today.css";

type Counter = "overdue" | "upcoming" | "waiting";
type AttentionRow = ReturnType<typeof buildTodaySummary>["attention"][number];

const counters = [
  { id: "overdue", label: "Overdue" },
  { id: "upcoming", label: "Next 7 days" },
  { id: "waiting", label: "Waiting on client" },
] as const;
const listSize = 6;

function taskCountLabel(count: number) {
  return count + (count === 1 ? " task" : " tasks");
}

export function TodayWorkspace({
  email, tasks, tasksLoading, tasksError, clientShareEnabled, onSearch, onMarkTaskDone, onMarkProjectDone, onShareProject,
}: {
  email: string;
  tasks: TaskRow[];
  tasksLoading: boolean;
  tasksError: string;
  clientShareEnabled: boolean;
  onSearch: (query: string) => void;
  onMarkTaskDone: (taskId: number) => Promise<void>;
  onMarkProjectDone: (projectId: string) => Promise<void>;
  onShareProject: (projectId: string) => void;
}) {
  const [data, setData] = useState<TodayData | null>(null);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Counter | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [today] = useState(todayDateOnly);
  const [pending, setPending] = useState(new Set<number>());
  const pendingIds = useRef(new Set<number>());
  const attentionHeading = useRef<HTMLHeadingElement>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareProjectId, setShareProjectId] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/dashboard/today", { signal: abort.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load Today");
        const snapshot = todayDataSchema.parse(await response.json());
        if (!abort.signal.aborted) setData(snapshot);
      })
      .catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [attempt]);

  const summary = useMemo(() => {
    if (!data?.projects || tasksLoading || tasksError) return null;
    const currentTasks = pending.size ? tasks.map((task) => pending.has(task.id) ? { ...task, status: "Done" } : task) : tasks;
    return buildTodaySummary(data.projects, currentTasks, today);
  }, [data, pending, tasks, tasksLoading, tasksError, today]);
  const projects = new Map(data?.projects?.map((project) => [project.id, project]));
  const taskProjectIds = new Set(tasks.map((task) => task.project_id ?? task.project?.id));
  const shareable = data?.projects?.filter((project) => !project.is_archived &&
    taskProjectIds.has(project.id)) ?? [];
  const matching = summary?.attention.filter(({ days, waiting }) =>
    filter === "overdue" ? days < 0 : filter === "upcoming" ? days >= 0 && days <= 7 : filter === "waiting" ? waiting : true) ?? [];
  const activities: TodayData["activity"] | undefined = data?.activity?.length ? data.activity
    : data?.activity && data.projects?.slice(0, listSize).map((project) => ({
      id: project.id, project_id: project.id, event_type: "project_created", event_title: "Project created",
      event_summary: null, created_at: project.created_at,
    }));

  const sublines = summary && {
    overdue: taskCountLabel(summary.taskCounts.overdue) + (summary.atRisk.length ? " · " + summary.atRisk.join(" · ") + " at risk" : ""),
    upcoming: taskCountLabel(summary.taskCounts.upcoming) + (summary.dueSoonAmounts.length ? " · " + summary.dueSoonAmounts.join(" · ") + " due" : " due soon"),
    waiting: summary.counts.waiting ? "Waiting for a reply" : "No replies pending",
  };

  function retry() {
    setFailed(false);
    setAttempt((current) => current + 1);
  }

  async function markTaskDone(row: AttentionRow) {
    const taskId = row.task?.id;
    if (!taskId || pendingIds.current.has(taskId)) return;
    pendingIds.current.add(taskId);
    setPending(new Set(pendingIds.current));
    try {
      await onMarkTaskDone(taskId);
      const projectId = row.projectId;
      const siblings = projectId ? tasks.filter((task) => (task.project_id ?? task.project?.id) === projectId &&
        task.id !== taskId && !task.is_archived && !task.deleted_at) : [];
      if (projectId && siblings.length === row.total - 1 &&
        siblings.every((task) => normalizeCanonicalTaskStatus(task.status) === "done") &&
        getProjectBoardStatus(row.project.status) !== "done") {
        showToast("All tasks are done. Mark the project as done?", "info", {
          action: { label: "Mark done", onClick: () => {
            void onMarkProjectDone(projectId).then(
              () => { retry(); showToast("Project marked done", "success"); },
              () => showToast("Could not update the project", "error"),
            );
          } },
        });
      } else {
        showToast("Task marked done", "success");
      }
    } catch {
      showToast("Could not mark the task done", "error");
    } finally {
      pendingIds.current.delete(taskId);
      setPending(new Set(pendingIds.current));
    }
  }

  return (
    <section className="tt-today" aria-label="Today">
      <header className="tt-today-header">
        <div>
          <h1 className="tt-heading">Hello, <bdi dir="auto">{getUserDisplayName(email)}</bdi></h1>
          <p className="tt-today-date">{data || failed ? formatCalendarDate(today, "full") : "Today"}</p>
          {summary && <p>
            {summary.attention.length} {summary.attention.length === 1 ? "project needs" : "projects need"} attention
            {" · "}{summary.taskCounts.overdue} overdue {summary.taskCounts.overdue === 1 ? "task" : "tasks"}
          </p>}
        </div>
        <form className="tt-today-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          onSearch(query.trim());
        }}>
          <Input type="search" label="Search projects or clients" hideLabel
            leadingIcon={<TodayIcon name="search" size={16} />} placeholder="Search projects or clients"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </form>
      </header>

      <div className="tt-today-counters">
        {counters.map(({ id, label }) => (
          <button type="button" className="tt-card tt-interactive-surface tt-today-counter" data-kind={id} key={id}
            aria-pressed={filter === id} disabled={!summary}
            onClick={() => { setFilter(filter === id ? null : id); setShowAll(false); }}>
            <span className="tt-today-counter-label"><TodayIcon name={id} />{label}</span>
            <strong className="tt-heading">{summary ? <AnimatedCount value={summary.counts[id]} /> : "—"}</strong>
            {sublines && <span className="tt-today-counter-detail">{sublines[id]}</span>}
          </button>
        ))}
      </div>

      <Card className="tt-today-card">
        <header><h2 className="tt-heading" ref={attentionHeading} tabIndex={-1}>Needs attention</h2>
          <Link href={getDashboardWorkspaceHref("tasks")} className="tt-button tt-focus" data-variant="text">All projects →</Link>
        </header>
        {failed || tasksError || (data && !data.projects) ? <EmptyState title="Could not load project attention"
          action={(failed || (data && !data.projects)) && <Button variant="secondary" onClick={retry}>Retry</Button>} />
          : !summary ? <p className="tt-today-placeholder" role="status">Loading projects…</p>
          : matching.length === 0 ? <EmptyState title={filter ? "No projects match this filter" : "You’re all caught up"}
            description={summary.activeCount === 0 ? "New projects with deadlines appear here." : undefined} />
          : (
            <ul className="tt-today-rows">
              {(showAll ? matching : matching.slice(0, listSize)).map((row) => {
                const { project, projectId, primaryTaskId, deadline, days, waiting, done, total, task } = row;
                const title = project.title || "Untitled project";
                return <li className="tt-today-attention tt-interactive-surface" key={project.id}>
                  <div className="tt-today-identity">
                    {project.client_name && <ClientAvatar name={project.client_name} clientId={project.client_id} />}
                    <div><strong><bdi dir="auto">{title}</bdi></strong>
                      {project.client_name && <p><bdi dir="auto">{project.client_name}</bdi></p>}
                    </div>
                  </div>
                  <div className="tt-today-due">
                    {deadline && (task ? <span className="tt-deadline tt-today-task-due"
                      data-urgency={days < 0 ? "overdue" : days <= 3 ? "soon" : "later"}>
                      <time dateTime={deadline} title={formatCalendarDate(deadline, "full")}>{getTaskDueLabel(deadline, days)}</time>
                      <span> · <bdi dir="auto">{task.task}</bdi></span>
                    </span> : <DeadlineBadge deadline={deadline} today={today} />)}
                    {waiting && <StatusPill status="waiting-on-client" />}
                  </div>
                  <div className="tt-today-progress">
                    <ProgressBar label={done + " of " + total + " tasks completed"} value={done} max={total} showValue={false} />
                    <span>{done}/{total}</span>
                  </div>
                  <div className="tt-today-row-actions">
                    <Link className="tt-button tt-focus tt-surface-target tt-today-open" data-variant="text" data-size="sm"
                      href={getProjectPageHref(projectId, task?.id ?? primaryTaskId)} aria-label={"Open " + title}>
                      <span>Open</span>
                    </Link>
                    {task && <Button variant="secondary" size="sm" className="tt-surface-control"
                      aria-label={"Mark task done: " + task.task} onClick={(event) => {
                        if (event.detail === 0) attentionHeading.current?.focus();
                        void markTaskDone(row);
                      }}>Mark task done</Button>}
                  </div>
                </li>;
              })}
            </ul>
          )}
        {summary && matching.length > listSize && <footer><Button variant="text" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer projects" : "Show all " + matching.length + " projects"}
        </Button></footer>}
      </Card>

      <div className="tt-today-secondary" data-messages={clientShareEnabled}>
        {clientShareEnabled && <Card className="tt-today-card">
          <header><h2 className="tt-heading">New client messages {Boolean(data?.messages?.count) &&
            <span className="tt-today-message-count">{data?.messages?.count}</span>}</h2></header>
          {failed || (data && !data.messages) ? <EmptyState title="Could not load client messages" />
            : !data ? <p className="tt-today-placeholder" role="status">Loading messages…</p>
            : !data.messages?.items.length ? <EmptyState title="You’re all caught up"
              description="Share a project link so clients can see their progress and reply here."
              action={shareable.length ? <Button variant="secondary" onClick={() => {
                setShareProjectId(shareable[0].id);
                setShareOpen(true);
              }}>Share a client link</Button> : <Link href={getDashboardWorkspaceHref("tasks")}
                className="tt-button tt-focus" data-variant="secondary">Browse projects to share</Link>} />
            : <ul className="tt-today-rows">
              {data.messages.items.map((message) => {
                const project = projects.get(message.project_id);
                const name = message.author_display_name || project?.client_name || "Client";
                const time = activityTime(message.created_at);
                return <li key={message.id} className="tt-today-message tt-interactive-surface">
                  <ClientAvatar name={name} clientId={project?.client_id} />
                  <div><strong><bdi dir="auto">{name}</bdi></strong>
                    {project?.client_name && name !== project.client_name && <> · <bdi dir="auto">{project.client_name}</bdi></>}
                    <p className="tt-today-message-body" dir="auto">{message.body}</p>
                    <time dateTime={message.created_at} title={time.title}>{time.label}</time>
                  </div>
                  <Link className="tt-button tt-focus tt-surface-target" data-variant="secondary" data-size="sm"
                    href={getProjectPageHref(message.project_id)}>Open project</Link>
                </li>;
              })}
            </ul>}
          {data?.messages && data.messages.count > data.messages.items.length && <footer>
            <p>Showing the {data.messages.items.length} most recent messages.</p>
          </footer>}
        </Card>}
        <Card className="tt-today-card tt-today-pipeline">
          <h2 className="tt-heading">Pipeline</h2>
          {summary ? <>
            <div><p>Active project budgets</p>
              <div className="tt-heading tt-today-pipeline-total">
                {summary.totals.length ? summary.totals.map((amount) => <bdi key={amount}>{amount}</bdi>) : "—"}
              </div>
              <p>{summary.activeCount} active {summary.activeCount === 1 ? "project" : "projects"}</p>
            </div>
            <dl>
              <div><dt>Due this month</dt><dd>{summary.dueThisMonth.join(" · ") || "—"}</dd></div>
              <div><dt>Overdue</dt><dd>{summary.overdueAmounts.join(" · ") || "—"}</dd></div>
            </dl>
          </> : <p role="status">{failed || tasksError || (data && !data.projects) ? "Project budgets unavailable" : "Loading project budgets…"}</p>}
        </Card>
      </div>

      <section className="tt-today-activity">
        <h2 className="tt-heading">Recent activity</h2>
        <Card className="tt-today-card">
          {activities?.length ? <ul className="tt-today-rows">
            {activities.map((event) => {
              const time = activityTime(event.created_at);
              const tone = activityIcon(event);
              return <li key={event.id} className="tt-today-activity-row tt-interactive-surface">
                <span className="tt-today-activity-icon" data-tone={tone}><TodayIcon name={tone} size={15} /></span>
                <div>
                  <strong><bdi dir="auto">{event.event_title}</bdi></strong>
                  {" · "}<Link className="tt-focus tt-surface-target" href={getProjectPageHref(event.project_id)}>
                    <bdi dir="auto">{projects.get(event.project_id)?.title || "Open project"}</bdi>
                  </Link>
                  {event.event_summary && <p dir="auto">{event.event_summary}</p>}
                </div>
                <time dateTime={event.created_at} title={time.title}>{time.label}</time>
              </li>;
            })}
          </ul> : <EmptyState title={failed || (data && !data.activity) ? "Could not load activity" : data ? "No recent activity" : "Loading activity…"} />}
        </Card>
      </section>

      <Dialog open={shareOpen} title="Share a client link" onClose={() => setShareOpen(false)}>
        <form className="tt-today-share-form" onSubmit={(event) => {
          event.preventDefault();
          setShareOpen(false);
          onShareProject(shareProjectId);
        }}>
          <Select label="Project" value={shareProjectId} onChange={(event) => setShareProjectId(event.target.value)} required>
            {shareable.map((project) => <option key={project.id} value={project.id}>{project.title || "Untitled project"}</option>)}
          </Select>
          <Button type="submit" disabled={!shareProjectId}>Open sharing</Button>
        </form>
      </Dialog>
    </section>
  );
}
