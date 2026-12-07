"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, Input, ProgressBar, StatusPill } from "@/app/components/ui/primitives";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { getDashboardWorkspaceHref, getProjectPageHref } from "@/lib/dashboard/workspace-navigation";
import { todayDataSchema, type TodayData } from "@/lib/dashboard/today-data";
import { formatCalendarDate, todayDateOnly } from "@/lib/tasks/date-only";
import type { TaskRow } from "../tasks/task-types";
import { getUserDisplayName } from "../overview-v3/dashboard-overview-utils";
import { formatProjectActivityDate } from "../projects/project-detail-data";
import { buildTodaySummary } from "./today-model";
import "./today.css";

type Counter = "overdue" | "upcoming" | "waiting";
const counters = [
  { id: "overdue", label: "Overdue" },
  { id: "upcoming", label: "Next 7 days" },
  { id: "waiting", label: "Waiting on client" },
] as const;
const listSize = 6;

export function TodayWorkspace({ email, tasks, tasksLoading, tasksError, clientShareEnabled, onSearch }: {
  email: string;
  tasks: TaskRow[];
  tasksLoading: boolean;
  tasksError: string;
  clientShareEnabled: boolean;
  onSearch: (query: string) => void;
}) {
  const [data, setData] = useState<TodayData | null>(null);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Counter | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [today] = useState(todayDateOnly);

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

  const summary = useMemo(() => data?.projects ? buildTodaySummary(data.projects, tasks, today) : null, [data, tasks, today]);
  const ready = summary && !tasksLoading && !tasksError;
  const projects = new Map(data?.projects?.map((project) => [project.id, project]));
  const matching = summary?.attention.filter(({ days, waiting }) =>
    filter === "overdue" ? days < 0 : filter === "upcoming" ? days >= 0 && days <= 7 : filter === "waiting" ? waiting : true) ?? [];
  const activities = data?.activity?.length ? data.activity : data?.activity && data.projects?.slice(0, listSize).map((project) => ({
    id: project.id, project_id: project.id, event_title: "Project created", event_summary: project.title, created_at: project.created_at,
  }));
  function retry() {
    setFailed(false);
    setAttempt((current) => current + 1);
  }

  return (
    <section className="tt-today" aria-label="Today">
      <header className="tt-today-header">
        <div>
          <h1 className="tt-heading">Hello, <bdi dir="auto">{getUserDisplayName(email)}</bdi></h1>
          <p>{data || failed ? formatCalendarDate(today, "full") : "Today"}{ready ? ` · ${summary.attention.length} ${summary.attention.length === 1 ? "project needs" : "projects need"} attention` : ""}</p>
        </div>
        <form className="tt-today-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          onSearch(query.trim());
        }}>
          <Input type="search" label="Search projects or clients" value={query}
            onChange={(event) => setQuery(event.target.value)} />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
      </header>

      <div className="tt-today-counters">
        {counters.map(({ id, label }) => (
          <button type="button" className="tt-card tt-focus tt-today-counter" data-kind={id} key={id}
            aria-pressed={filter === id} disabled={!ready}
            onClick={() => { setFilter(filter === id ? null : id); setShowAll(false); }}>
            <span><i aria-hidden="true" />{label}</span>
            <strong className="tt-heading">{ready ? summary.counts[id] : "—"}</strong>
          </button>
        ))}
      </div>

      <Card className="tt-today-card">
        <header><h2 className="tt-heading">Needs attention</h2>
          <Link href={getDashboardWorkspaceHref("tasks")} className="tt-button tt-focus" data-variant="text">All projects →</Link>
        </header>
        {failed || tasksError || (data && !data.projects) ? <EmptyState title="Could not load project attention"
          action={(failed || (data && !data.projects)) && <Button variant="secondary" onClick={retry}>Retry</Button>} />
          : !ready ? <p className="tt-today-placeholder" role="status">Loading projects…</p>
          : matching.length === 0 ? <EmptyState title={filter ? "No projects match this filter" : "You’re all caught up"}
            description={summary.activeCount === 0 ? "New projects with deadlines appear here." : undefined} />
          : (
            <ul className="tt-today-rows">
              {(showAll ? matching : matching.slice(0, listSize)).map(({ project, deadline, waiting, done, total, task }) => (
                <li className="tt-today-attention" key={project.id}>
                  <div className="tt-today-identity">
                    {project.client_name && <ClientAvatar name={project.client_name} clientId={project.client_id} />}
                    <div><strong><bdi dir="auto">{project.title || "Untitled project"}</bdi></strong>
                      <p>{project.client_name && <bdi dir="auto">{project.client_name}</bdi>}
                        {task && <> · Next: <bdi dir="auto">{task.task}</bdi></>}</p>
                    </div>
                  </div>
                  <div className="tt-today-due">
                    {deadline && <DeadlineBadge deadline={deadline} today={today} />}
                    {waiting && <StatusPill status="waiting-on-client" />}
                  </div>
                  <div className="tt-today-progress">
                    <ProgressBar label={`${done} of ${total} tasks completed`} value={done} max={total} showValue={false} />
                    <span>{done}/{total}</span>
                  </div>
                  <Link className="tt-button tt-focus" data-variant="text" data-size="sm"
                    href={getProjectPageHref(project.id, task?.id)} aria-label={`Open ${project.title || "project"}`}>Open</Link>
                </li>
              ))}
            </ul>
          )}
        {ready && matching.length > listSize && <footer><Button variant="text" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer projects" : `Show all ${matching.length} projects`}
        </Button></footer>}
      </Card>

      <div className="tt-today-secondary" data-messages={clientShareEnabled}>
        {clientShareEnabled && <Card className="tt-today-card">
          <header><h2 className="tt-heading">New client messages {Boolean(data?.messages?.count) &&
            <span className="tt-today-message-count">{data?.messages?.count}</span>}</h2></header>
          {failed || (data && !data.messages) ? <EmptyState title="Could not load client messages" />
            : !data ? <p className="tt-today-placeholder" role="status">Loading messages…</p>
            : !data.messages?.items.length ? <EmptyState title="No new client messages" />
            : <ul className="tt-today-rows">
              {data.messages.items.map((message) => {
                const project = projects.get(message.project_id);
                const name = message.author_display_name || project?.client_name || "Client";
                return <li key={message.id} className="tt-today-message">
                  <ClientAvatar name={name} clientId={project?.client_id} />
                  <div><strong><bdi dir="auto">{name}</bdi></strong>
                    {project?.client_name && name !== project.client_name && <> · <bdi dir="auto">{project.client_name}</bdi></>}
                    <p className="tt-today-message-body" dir="auto">{message.body}</p>
                    <time dateTime={message.created_at}>{formatProjectActivityDate(message.created_at)}</time>
                  </div>
                  <Link className="tt-button tt-focus" data-variant="secondary" data-size="sm"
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
              <strong className="tt-heading tt-today-pipeline-total">{summary.totals.length ? summary.totals.join(" · ") : "—"}</strong>
              <p>{summary.activeCount} active {summary.activeCount === 1 ? "project" : "projects"}</p>
            </div>
            <dl>
              <div><dt>Due this month</dt><dd>{summary.dueThisMonth.join(" · ") || "—"}</dd></div>
              <div><dt>Overdue</dt><dd>{summary.overdueAmounts.join(" · ") || "—"}</dd></div>
            </dl>
          </> : <p role="status">{failed || data ? "Project budgets unavailable" : "Loading project budgets…"}</p>}
        </Card>
      </div>

      <section className="tt-today-activity">
        <h2 className="tt-heading">Recent activity</h2>
        <Card className="tt-today-card">
          {activities?.length ? <ul className="tt-today-rows">
            {activities.map((event) => <li key={event.id} className="tt-today-activity-row">
              <time dateTime={event.created_at}>{formatProjectActivityDate(event.created_at)}</time>
              <div><Link className="tt-focus" href={getProjectPageHref(event.project_id)}><bdi dir="auto">{event.event_title}</bdi></Link>
                {event.event_summary && <p dir="auto">{event.event_summary}</p>}</div>
            </li>)}
          </ul> : <EmptyState title={failed || (data && !data.activity) ? "Could not load activity" : data ? "No recent activity" : "Loading activity…"} />}
        </Card>
      </section>
    </section>
  );
}
