import type { TodayProject } from "@/lib/dashboard/today-data";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { dateOnlyToLocalDate, formatCalendarDate, parseStoredDeadline, type DateOnly } from "@/lib/tasks/date-only";
import { differenceInCalendarDays } from "@/lib/tasks/get-deadline-ui";
import { normalizeStoredCurrency, parseAmount } from "@/lib/tasks/parse-amount";
import { getProjectBoardStatus, getProjectBudget } from "../projects/projects-model";
import type { TaskRow } from "../tasks/task-types";
import { buildTaskProjectGroups } from "../tasks/task-utils";

type WorkspaceProject = {
  project: TodayProject;
  projectId: string | null;
  primaryTaskId?: number;
  tasks: TaskRow[];
};

function reconcileProjects(projects: TodayProject[], tasks: TaskRow[]) {
  const inventory = new Map<string, WorkspaceProject>(projects.map((project) => [
    project.id, { project, projectId: project.id, tasks: [] },
  ]));
  const groups = buildTaskProjectGroups(tasks.filter((task) =>
    !task.deleted_at && !task.is_archived && !task.project?.deleted_at && !task.project?.is_archived));
  for (const group of groups) {
    const stored = group.project;
    const id = group.project_id ?? group.key;
    const entry = inventory.get(id);
    if (entry) {
      entry.tasks = group.tasks;
      continue;
    }
    if (group.project_id && !stored) continue;
    const legacyBudget = stored ? null : getProjectBudget(group);
    const budget = legacyBudget && typeof legacyBudget !== "string" ? legacyBudget : null;
    inventory.set(id, {
      projectId: group.project_id ?? null,
      primaryTaskId: group.primaryTask.id,
      tasks: group.tasks,
      project: {
        id, title: group.projectTitle, client_id: stored?.client_id ?? group.primaryTask.client?.id ?? null,
        client_name: group.clientName, status: group.status, is_archived: group.is_archived ?? null,
        amount: stored?.amount ?? null, amount_value: stored?.amount_value ?? budget?.value ?? null,
        currency_code: stored?.currency_code ?? budget?.currency ?? null,
        deadline_date: stored?.deadline_date ?? (stored ? null : group.deadline_date ?? null),
        deadline_text: stored?.deadline_text ?? (stored ? null : group.deadline_original_text ?? null),
        created_at: group.created_at ?? "",
      },
    });
  }
  return [...inventory.values()];
}

function addBudget(totals: Map<string, number>, project: TodayProject) {
  const parsed = parseAmount(project.amount);
  const value = project.amount_value ?? parsed.amountValue;
  const code = normalizeStoredCurrency(project.currency_code) ?? parsed.currencyCode;
  if (value !== null && Number.isFinite(value) && code) {
    totals.set(code, (totals.get(code) ?? 0) + value);
  }
}

function displayTotals(totals: Map<string, number>) {
  return [...totals].sort(([a], [b]) => Number(b === "USD") - Number(a === "USD") || a.localeCompare(b, "en"))
    .map(([code, value]) => new Intl.NumberFormat("en-US", {
      style: "currency", currency: code, minimumFractionDigits: 0,
    }).format(value));
}

export function getTaskDueLabel(date: DateOnly, days: number) {
  if (days < 0) return "Task overdue";
  if (days === 0) return "Task due today";
  return "Task due " + formatCalendarDate(date, "weekday");
}

function taskDay(task: TaskRow) {
  return parseStoredDeadline(task.deadline_date) ?? parseStoredDeadline(task.deadline_original_text) ?? parseStoredDeadline(task.deadline);
}

export function buildTodaySummary(projects: TodayProject[], tasks: TaskRow[], today: DateOnly) {
  const active = reconcileProjects(projects, tasks)
    .filter(({ project }) => !project.is_archived && getProjectBoardStatus(project.status) !== "done");
  const totals = new Map<string, number>();
  const dueThisMonth = new Map<string, number>();
  const overdueAmounts = new Map<string, number>();
  const atRisk = new Map<string, number>();
  const dueSoonAmounts = new Map<string, number>();
  const counts = { overdue: 0, upcoming: 0, waiting: 0 };
  const taskCounts = { overdue: 0, upcoming: 0 };
  const base = dateOnlyToLocalDate(today);
  function daysUntil(day: DateOnly) {
    return differenceInCalendarDays(dateOnlyToLocalDate(day), base);
  }

  const attention = active.flatMap(({ project, projectId, primaryTaskId, tasks: projectTasks }) => {
    const projectDate = parseStoredDeadline(project.deadline_date) ?? parseStoredDeadline(project.deadline_text);
    let done = 0;
    let nextTask: { task: TaskRow; day: DateOnly } | null = null;
    for (const task of projectTasks) {
      if (normalizeCanonicalTaskStatus(task.status) === "done") {
        done += 1;
        continue;
      }
      const day = taskDay(task);
      if (!day) continue;
      const days = daysUntil(day);
      if (days < 0) taskCounts.overdue += 1;
      if (days >= 0 && days <= 7) taskCounts.upcoming += 1;
      if (!nextTask || day < nextTask.day || (day === nextTask.day && task.id < nextTask.task.id)) {
        nextTask = { task, day };
      }
    }
    const driver = nextTask && (!projectDate || nextTask.day <= projectDate) ? nextTask : null;
    const deadline = driver?.day ?? projectDate;
    const days = deadline ? daysUntil(deadline) : Infinity;
    const waiting = getProjectBoardStatus(project.status) === "waiting-on-client";
    if (days < 0) {
      counts.overdue += 1;
      addBudget(atRisk, project);
    }
    if (days >= 0 && days <= 7) {
      counts.upcoming += 1;
      addBudget(dueSoonAmounts, project);
    }
    if (waiting) counts.waiting += 1;
    addBudget(totals, project);
    if (projectDate && projectDate < today) addBudget(overdueAmounts, project);
    if (projectDate?.slice(0, 7) === today.slice(0, 7) && projectDate >= today) addBudget(dueThisMonth, project);
    return days <= 7 || waiting ? [{
      project, projectId, primaryTaskId, deadline, days, waiting, done, total: projectTasks.length,
      task: driver?.task ?? null,
    }] : [];
  }).sort((a, b) => a.days - b.days || a.project.id.localeCompare(b.project.id));

  return {
    attention, counts, taskCounts, activeCount: active.length, totals: displayTotals(totals),
    dueThisMonth: displayTotals(dueThisMonth), overdueAmounts: displayTotals(overdueAmounts),
    atRisk: displayTotals(atRisk), dueSoonAmounts: displayTotals(dueSoonAmounts),
  };
}
