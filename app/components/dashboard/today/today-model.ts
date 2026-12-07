import type { TodayProject } from "@/lib/dashboard/today-data";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { dateOnlyToLocalDate, parseStoredDeadline, type DateOnly } from "@/lib/tasks/date-only";
import { differenceInCalendarDays } from "@/lib/tasks/get-deadline-ui";
import { parseAmount } from "@/lib/tasks/parse-amount";
import { getProjectBoardStatus } from "../projects/projects-model";
import type { TaskRow } from "../tasks/task-types";

function addBudget(totals: Map<string, number>, project: TodayProject) {
  const parsed = parseAmount(project.amount);
  const value = project.amount_value ?? parsed.amountValue;
  const code = (project.currency_code || parsed.currencyCode)?.trim().toUpperCase();
  if (value !== null && Number.isFinite(value) && code && /^[A-Z]{3}$/.test(code)) {
    totals.set(code, (totals.get(code) ?? 0) + value);
  }
}

function displayTotals(totals: Map<string, number>) {
  return [...totals].sort(([a], [b]) => a.localeCompare(b, "en")).map(([code, value]) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: 0 }).format(value));
}

export function buildTodaySummary(projects: TodayProject[], tasks: TaskRow[], today: DateOnly) {
  const tasksByProject = new Map<string, TaskRow[]>();
  for (const task of tasks) {
    if (!task.project_id || task.deleted_at || task.is_archived) continue;
    const previous = tasksByProject.get(task.project_id);
    if (previous) previous.push(task);
    else tasksByProject.set(task.project_id, [task]);
  }

  const active = projects.filter((project) => !project.is_archived && getProjectBoardStatus(project.status) !== "done");
  const totals = new Map<string, number>();
  const dueThisMonth = new Map<string, number>();
  const overdueAmounts = new Map<string, number>();
  const counts = { overdue: 0, upcoming: 0, waiting: 0 };
  const base = dateOnlyToLocalDate(today);
  const attention = active.flatMap((project) => {
    const projectTasks = tasksByProject.get(project.id) ?? [];
    const done = projectTasks.filter(({ status }) => normalizeCanonicalTaskStatus(status) === "done");
    const projectDate = parseStoredDeadline(project.deadline_date ?? project.deadline_text);
    const candidates = projectTasks.filter(({ status }) => normalizeCanonicalTaskStatus(status) !== "done")
      .map((task) => ({ task, day: parseStoredDeadline(task.deadline_date || task.deadline_original_text || task.deadline) }))
      .filter(({ day }) => day !== null)
      .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || a.task.id - b.task.id);
    const nextTask = candidates[0];
    const taskDate = nextTask?.day;
    const deadline = taskDate && (!projectDate || taskDate < projectDate) ? taskDate : projectDate;
    const days = deadline ? differenceInCalendarDays(dateOnlyToLocalDate(deadline), base) : Infinity;
    const waiting = getProjectBoardStatus(project.status) === "waiting-on-client";
    if (days < 0) counts.overdue += 1;
    if (days >= 0 && days <= 7) counts.upcoming += 1;
    if (waiting) counts.waiting += 1;
    addBudget(totals, project);
    if (projectDate && projectDate < today) addBudget(overdueAmounts, project);
    if (projectDate?.slice(0, 7) === today.slice(0, 7) && projectDate >= today) addBudget(dueThisMonth, project);
    return days <= 7 || waiting ? [{
      project, deadline, days, waiting, done: done.length, total: projectTasks.length,
      task: taskDate && taskDate === deadline ? nextTask.task : null,
    }] : [];
  }).sort((a, b) => a.days - b.days || a.project.id.localeCompare(b.project.id));

  return {
    attention, counts, activeCount: active.length, totals: displayTotals(totals),
    dueThisMonth: displayTotals(dueThisMonth), overdueAmounts: displayTotals(overdueAmounts),
  };
}
