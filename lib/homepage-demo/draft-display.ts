import { dateOnlyToLocalDate, parseDateOnly } from "@/lib/tasks/date-only";

export type HomepageDemoReviewPriority = "Low" | "Medium" | "High";

export type HomepageDemoPublicReviewSubtask = {
  task: string;
  priority: HomepageDemoReviewPriority | null;
  deadlineText: string | null;
  deadlineDate: string | null;
  amountText: string | null;
  amountValue: number | null;
  currencyCode: string | null;
  order: number;
};

export type HomepageDemoPublicReviewDraft = {
  title: string;
  summary: string | null;
  clientName: string | null;
  contactName: string | null;
  clientEmail: string | null;
  clientPhone: string | null;
  clientNotes: string | null;
  amountText: string | null;
  amountValue: number | null;
  currencyCode: string | null;
  deadlineText: string | null;
  deadlineDate: string | null;
  priority: HomepageDemoReviewPriority | null;
  subtasks: HomepageDemoPublicReviewSubtask[];
};

export function formatBudget(draft: HomepageDemoPublicReviewDraft): string | null {
  if (draft.amountValue !== null && draft.currencyCode) {
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: draft.currencyCode,
        maximumFractionDigits: draft.amountValue % 1 === 0 ? 0 : 2,
      }).format(draft.amountValue);
    } catch {
      // Unknown currency code: fall back to the text below.
    }
  }

  return draft.amountText ?? draft.amountValue?.toLocaleString("en-US") ?? null;
}

type Deadline = Pick<HomepageDemoPublicReviewDraft, "deadlineDate" | "deadlineText">;

export function displayDeadline({ deadlineDate, deadlineText }: Deadline) {
  const day = parseDateOnly(deadlineDate) ?? parseDateOnly(deadlineText);
  const date = day && dateOnlyToLocalDate(day).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric",
  });
  // A distinct literal phrase alongside a normalized day carries review evidence.
  const quote = deadlineText && deadlineText !== day && (day || /\bnext\b/i.test(deadlineText))
    ? deadlineText : null;
  return { label: date ?? deadlineText, quote };
}

export function draftDeadline(draft: HomepageDemoPublicReviewDraft) {
  const project = displayDeadline(draft);
  const tasks = draft.subtasks.filter(task => task.deadlineDate || task.deadlineText);
  if (project.label || tasks.length !== 1) return { ...project, task: null };
  return { ...displayDeadline(tasks[0]), task: tasks[0].task };
}
