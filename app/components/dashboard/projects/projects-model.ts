import type { TaskPriorityFilter, TaskSortOption } from "../task-filters";
import type { TaskProjectGroup, TaskRow } from "../tasks/task-types";
import { buildTaskProjectGroups } from "../tasks/task-utils";
import { matchesTaskSearch } from "../task-filters";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { compareDateOnly, dateOnlyToLocalDate, parseStoredDeadline, type DateOnly } from "@/lib/tasks/date-only";
import { differenceInCalendarDays } from "@/lib/tasks/get-deadline-ui";
import { normalizeStoredCurrency, parseAmount } from "@/lib/tasks/parse-amount";

export const PROJECT_STATUSES = [
  { id: "not-started", label: "Not started", value: "New" },
  { id: "in-progress", label: "In progress", value: "In Progress" },
  { id: "waiting-on-client", label: "Waiting on client", value: "Waiting on client" },
  { id: "done", label: "Done", value: "Done" },
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number]["id"];
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number]["value"];

export function getProjectBoardStatus(value: string): ProjectStatus {
  const normalized = value.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (normalized === "waiting on client" || normalized === "waiting for client") return "waiting-on-client";
  if (normalized === "progress") return "in-progress";

  switch (normalizeCanonicalTaskStatus(normalized)) {
    case "done":
      return "done";
    case "review":
    case "urgent":
    case "in_progress":
      return "in-progress";
    default:
      return "not-started";
  }
}

export function getProjectClientKey(project: TaskProjectGroup) {
  const id = project.project?.client_id || project.primaryTask.client?.id;
  return id ? `id:${id}` : `name:${project.clientName.trim().toLowerCase()}`;
}

export function getProjectDeadline(project: TaskProjectGroup) {
  if (project.project) return project.project.deadline_date || project.project.deadline_text || null;
  return project.deadline_date || project.deadline_original_text || project.deadline || null;
}

export function canCompleteProject(project: TaskProjectGroup) {
  return Boolean(project.project_id && !project.project?.is_archived &&
    getProjectBoardStatus(project.status) !== "done" && project.subtasks.length &&
    project.subtasks.every(({ status }) => normalizeCanonicalTaskStatus(status) === "done"));
}

export function buildWorkspaceProjectGroups(tasks: TaskRow[], statsTasks: TaskRow[], archived: boolean) {
  const groups = buildTaskProjectGroups(tasks.filter(({ project }) => !project?.deleted_at &&
    (archived || !project?.is_archived)));
  const known = new Set(groups.map(({ project_id }) => project_id));
  const anchors: TaskRow[] = [];
  for (const task of statsTasks) {
    const project = task.project;
    if (!project?.id || project.deleted_at || Boolean(project.is_archived) !== archived || known.has(project.id)) continue;
    // Stats retain soft-deleted tasks. Use their owned project data to keep
    // the project reachable after the last task is removed.
    known.add(project.id);
    anchors.push(task);
  }
  return [
    ...groups,
    ...buildTaskProjectGroups(anchors).map((group) => ({
      ...group, tasks: [], taskIds: [], subtasks: [], subtaskCount: 0, completedSubtaskCount: 0,
    })),
  ];
}

type ProjectFilters = {
  search: string;
  status: ProjectStatus | "all";
  priority: TaskPriorityFilter;
  client: string;
  sort: TaskSortOption;
};

const compareText = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;

function createdTime(project: TaskProjectGroup) {
  return Date.parse(project.created_at ?? "") || 0;
}

function compareDeadlines(a: TaskProjectGroup, b: TaskProjectGroup, direction: number) {
  const first = parseStoredDeadline(getProjectDeadline(a));
  const second = parseStoredDeadline(getProjectDeadline(b));
  if (!first || !second) return Number(Boolean(second)) - Number(Boolean(first));
  return direction * compareDateOnly(first, second);
}

export function filterAndSortProjects(projects: TaskProjectGroup[], filters: ProjectFilters) {
  const term = filters.search.trim().toLowerCase();
  const matches = projects.filter((project) =>
    (filters.status === "all" || getProjectBoardStatus(project.status) === filters.status) &&
    (filters.priority === "all" || project.priority.trim().toLowerCase() === filters.priority) &&
    (!filters.client || getProjectClientKey(project) === filters.client) &&
    (!term ||
      [project.projectTitle, project.clientName, project.projectSummary, project.status]
        .some((text) => text.toLowerCase().includes(term)) ||
      project.tasks.some((task) => matchesTaskSearch(task, term))),
  );

  function compare(a: TaskProjectGroup, b: TaskProjectGroup) {
    switch (filters.sort) {
      case "created-desc": return createdTime(b) - createdTime(a);
      case "created-asc": return createdTime(a) - createdTime(b);
      case "client-asc": return compareText(a.clientName, b.clientName);
      case "client-desc": return compareText(b.clientName, a.clientName);
      case "task-asc": return compareText(a.projectTitle, b.projectTitle);
      case "task-desc": return compareText(b.projectTitle, a.projectTitle);
      case "deadline-desc": return compareDeadlines(a, b, -1);
      case "deadline-asc": return compareDeadlines(a, b, 1);
    }
  }

  return matches.sort((a, b) =>
    compare(a, b) || compareText(a.projectTitle, b.projectTitle) ||
    compareText(a.clientName, b.clientName) || a.key.localeCompare(b.key, "en"),
  );
}

const DEADLINE_GROUPS = [
  { id: "overdue", label: "Overdue" },
  { id: "week", label: "This week" },
  { id: "later", label: "Later" },
  { id: "none", label: "No deadline" },
  { id: "completed", label: "Completed" },
] as const;

export function groupProjectsByDeadline(projects: TaskProjectGroup[], today: DateOnly) {
  const base = dateOnlyToLocalDate(today);
  const entries: Record<(typeof DEADLINE_GROUPS)[number]["id"], TaskProjectGroup[]> = {
    overdue: [], week: [], later: [], none: [], completed: [],
  };
  for (const project of projects) {
    if (getProjectBoardStatus(project.status) === "done") {
      entries.completed.push(project);
      continue;
    }
    const date = parseStoredDeadline(getProjectDeadline(project));
    if (!date) {
      entries.none.push(project);
      continue;
    }
    const days = differenceInCalendarDays(dateOnlyToLocalDate(date), base);
    entries[days < 0 ? "overdue" : days <= 7 ? "week" : "later"].push(project);
  }
  return DEADLINE_GROUPS.map((group) => ({ ...group, projects: entries[group.id] }))
    .filter((group) => group.projects.length > 0);
}

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function formatMoney(value: number, currency?: string | null) {
  const code = normalizeStoredCurrency(currency);
  if (!code || !/^[A-Z]{3}$/.test(code)) return numberFormat.format(value);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 0,
  }).format(value);
}

export function formatProjectBudget({ project, tasks }: TaskProjectGroup) {
  const budget = getProjectBudget({ project, tasks });
  return typeof budget === "string" ? budget : formatMoney(budget.value, budget.currency);
}

type StoredBudget = { amount?: string | null; amount_value?: number | null; currency_code?: string | null };

export function getProjectBudget({ project, tasks }: {
  project?: StoredBudget | null;
  tasks: readonly StoredBudget[];
}) {
  const projectAmount = project?.amount;
  const parsedProjectAmount = parseAmount(projectAmount);
  const amount = project?.amount_value ?? parsedProjectAmount.amountValue;
  if (amount != null && Number.isFinite(amount)) {
    return { value: amount, currency: normalizeStoredCurrency(project?.currency_code) ?? parsedProjectAmount.currencyCode };
  }
  if (projectAmount?.trim()) return projectAmount.trim();

  const amounts = tasks.map((task) => {
    const parsed = parseAmount(task.amount);
    return { ...parsed, amountValue: task.amount_value ?? parsed.amountValue,
      currencyCode: normalizeStoredCurrency(task.currency_code) ?? parsed.currencyCode };
  }).filter(({ rawText, amountValue }) => rawText || amountValue !== null);
  if (!amounts.length) return "—";
  const codes = new Set(amounts.map((part) => part.currencyCode));
  if (codes.size > 1) return "Mixed currencies";
  const [first] = amounts;
  if (amounts.length === 1 || amounts.every((part) =>
    part.amountValue !== null && part.amountValue === first.amountValue)) {
    return first.amountValue === null ? first.rawText : { value: first.amountValue, currency: first.currencyCode };
  }
  if (!first.currencyCode || amounts.some((part) => part.amountValue === null)) return "—";
  return { value: amounts.reduce((total, part) => total + (part.amountValue ?? 0), 0), currency: first.currencyCode };
}

export function formatProjectBudgetTotals(projects: TaskProjectGroup[]) {
  const byCurrency = new Map<string, number>();
  for (const project of projects) {
    addProjectBudget(byCurrency, getProjectBudget(project));
  }
  return formatBudgetTotals(byCurrency);
}

export function addProjectBudget(byCurrency: Map<string, number>, budget: ReturnType<typeof getProjectBudget>) {
  if (typeof budget === "string" || !budget.currency || !Number.isFinite(budget.value)) return;
  byCurrency.set(budget.currency, (byCurrency.get(budget.currency) ?? 0) + budget.value);
}

export function formatBudgetTotals(byCurrency: Map<string, number>, { usdFirst = false } = {}) {
  return Array.from(byCurrency)
    .sort(([first], [second]) =>
      (usdFirst ? Number(second === "USD") - Number(first === "USD") : 0) || first.localeCompare(second, "en"))
    .map(([code, total]) => formatMoney(total, code));
}
