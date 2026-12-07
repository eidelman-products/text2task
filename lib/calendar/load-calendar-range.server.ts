import { dateOnlyToLocalDate, localDateToDateOnly, parseStoredDeadline } from "@/lib/tasks/date-only";
import { readAllRows } from "@/lib/supabase/read-all-rows";
import { normalizeEmbeddedRelation } from "@/lib/supabase/joined-row";
import { z } from "zod";
import { getDeadlineUi } from "@/lib/tasks/get-deadline-ui";
import {
  CALENDAR_EVENT_SELECT,
  normalizeCalendarEventRow,
  type CalendarEventRelationRow,
} from "@/lib/calendar/calendar-events-repository.server";
import type { CalendarItem, CalendarRangeQuery, ProjectDeadlineCalendarItem, TaskDeadlineCalendarItem } from "@/lib/calendar/calendar-types";

/**
 * Server-only Work Calendar read model: merges project deadlines (a
 * read-time projection of `projects.deadline_date` -- never persisted or
 * duplicated) with persisted `calendar_events` rows into one sorted
 * `CalendarItem[]`. This is the only place these two sources are combined;
 * no UI component queries Supabase directly.
 *
 * Matches lib/supabase/query-builder-like.ts's documented pattern: the real
 * Supabase client has no `Database` schema generic, so its query-builder
 * methods carry a very deep inferred type that overflows TypeScript's
 * structural-assignability depth limit when compared directly against a
 * named interface. `supabase` is accepted through an unconstrained generic
 * and narrowed with one `as` assertion per query.
 */
type CalendarQueryResult = {
  data: Record<string, unknown>[] | null;
  error: unknown;
};

interface RangeFilterChain extends PromiseLike<CalendarQueryResult> {
  eq(column: string, value: unknown): this;
  is(column: string, value: unknown): this;
  or(filters: string): this;
  gte(column: string, value: unknown): this;
  lte(column: string, value: unknown): this;
  order(column: string): this;
  range(from: number, to: number): PromiseLike<CalendarQueryResult>;
}

type LoadCalendarRangeSupabaseLikeClient = {
  from: (table: string) => {
    select: (columns: string) => RangeFilterChain;
  };
};

export type LoadCalendarRangeResult =
  | { ok: true; items: CalendarItem[] }
  | { ok: false; status: number; error: string };

const PROJECT_DEADLINE_SELECT = `
  id,
  title,
  status,
  priority,
  deadline_text,
  deadline_date,
  client_name,
  client_id
`;

type ProjectDeadlineRow = {
  id: string;
  title: string | null;
  status: string | null;
  priority: string | null;
  deadline_text: string | null;
  deadline_date: string | null;
  client_name: string | null;
  client_id?: string | null;
};

/**
 * Returns `null` for a row whose `deadline_date` doesn't parse -- should be
 * unreachable given the query itself filters on a non-null range, but a raw
 * database row is never trusted blindly (see the identical reasoning in
 * calendar-events-repository.server.ts's normalizeCalendarEventRow).
 */
function normalizeProjectDeadlineRow(
  row: ProjectDeadlineRow
): ProjectDeadlineCalendarItem | null {
  const date = parseStoredDeadline(row.deadline_date);
  if (!date) return null;

  // Overdue classification is reused verbatim from getDeadlineUi -- never
  // reimplemented here (see lib/tasks/get-deadline-ui.ts, already
  // timezone-safe and already the single source of truth for this
  // classification everywhere else project deadlines are displayed).
  const deadlineUi = getDeadlineUi(row.deadline_text, row.deadline_date, row.status);

  return {
    kind: "project_deadline",
    id: `project:${row.id}`,
    date,
    projectId: row.id,
    title: row.title ?? "Untitled project",
    ...(row.client_id ? { clientId: row.client_id } : {}),
    clientName: row.client_name,
    status: row.status,
    priority: row.priority,
    isOverdue: deadlineUi.isOverdue,
  };
}

const taskProject = z.object({
  client_id: z.string().nullable(),
  client_name: z.string().nullable(),
  is_archived: z.boolean().nullable(),
  deleted_at: z.string().nullable(),
});

const taskDeadline = z.object({
  id: z.number().int().positive(),
  project_id: z.string().nullable(),
  client_id: z.string().nullable(),
  client_name: z.string().nullable(),
  task_title: z.string(),
  status: z.string().nullable(),
  priority: z.string().nullable(),
  deadline_date: z.string().nullable(),
  deadline_text: z.string().nullable(),
  projects: z.union([taskProject, z.array(taskProject)]).nullable(),
});

function normalizeTaskDeadline(value: unknown, range: CalendarRangeQuery): TaskDeadlineCalendarItem | null {
  const parsed = taskDeadline.safeParse(value);
  if (!parsed.success) return null;
  const row = parsed.data;
  const project = normalizeEmbeddedRelation(row.projects);
  if (project?.is_archived || project?.deleted_at) return null;
  const date = parseStoredDeadline(row.deadline_date) ?? parseStoredDeadline(row.deadline_text);
  if (!date || date < range.start || date > range.end) return null;
  return {
    kind: "task_deadline", id: `task:${row.id}`, date, taskId: row.id, projectId: row.project_id,
    title: row.task_title || "Untitled task", clientName: project?.client_name || row.client_name,
    clientId: project?.client_id ?? row.client_id, status: row.status, priority: row.priority,
    isOverdue: getDeadlineUi(null, date, row.status).isOverdue,
  };
}

export async function loadCalendarRange<Client>({
  supabase,
  userId,
  range,
}: {
  supabase: Client;
  userId: string;
  range: CalendarRangeQuery;
}): Promise<LoadCalendarRangeResult> {
  const client = supabase as LoadCalendarRangeSupabaseLikeClient;

  // Project deadlines: active (non-archived, non-deleted) projects only,
  // per docs/TEXT2TASK_WORK_CALENDAR_MAPPING.md section 6 / the locked
  // architecture decisions for this milestone. Done projects WITH a
  // deadline are still included (a future UI can de-emphasize them) -- the
  // gte/lte range comparison against deadline_date already excludes
  // no-deadline rows on its own (NULL compared to anything is never true
  // in SQL), so no separate `not null` filter is needed.
  const projectQuery = client
    .from("projects")
    .select(PROJECT_DEADLINE_SELECT)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .or("is_archived.eq.false,is_archived.is.null")
    .gte("deadline_date", range.start)
    .lte("deadline_date", range.end).order("deadline_date").order("id");
  const eventQuery = client
    .from("calendar_events")
    .select(CALENDAR_EVENT_SELECT)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .gte("event_date", range.start)
    .lte("event_date", range.end).order("event_date").order("id");

  // The legacy task column is timestamptz. Use a half-open UTC range to
  // include every stored time on the last calendar day.
  const dayAfter = dateOnlyToLocalDate(range.end);
  dayAfter.setDate(dayAfter.getDate() + 1);
  const endExclusive = localDateToDateOnly(dayAfter);
  const taskQuery = client.from("tasks")
    .select("id, project_id, client_id, client_name, task_title, status, priority, deadline_date, deadline_text, projects(client_id,client_name,is_archived,deleted_at)")
    .eq("user_id", userId).is("deleted_at", null)
    .or("is_archived.eq.false,is_archived.is.null")
    .or(`and(deadline_date.gte.${range.start}T00:00:00Z,deadline_date.lt.${endExclusive}T00:00:00Z),and(deadline_date.is.null,deadline_text.gte.${range.start},deadline_text.lt.${endExclusive})`)
    .order("id");
  const [projects, events, tasks] = await Promise.all([
    readAllRows((from, to) => projectQuery.range(from, to)),
    readAllRows((from, to) => eventQuery.range(from, to)),
    readAllRows((from, to) => taskQuery.range(from, to)),
  ]);
  const { data: projectRows, error: projectsError } = projects;
  const { data: eventRows, error: eventsError } = events;
  if (projectsError) {
    return { ok: false, status: 500, error: "Could not load project deadlines." };
  }
  if (tasks.error) {
    return { ok: false, status: 500, error: "Could not load task due dates." };
  }
  if (eventsError) {
    return { ok: false, status: 500, error: "Could not load calendar events." };
  }

  const projectItems = ((projectRows ?? []) as ProjectDeadlineRow[])
    .map(normalizeProjectDeadlineRow)
    .filter((item): item is ProjectDeadlineCalendarItem => item !== null);

  const eventItems = ((eventRows ?? []) as CalendarEventRelationRow[])
    .map(normalizeCalendarEventRow)
    .filter((item): item is NonNullable<ReturnType<typeof normalizeCalendarEventRow>> => item !== null);

  return {
    ok: true,
    items: [...projectItems, ...eventItems, ...(tasks.data ?? []).flatMap((row) => {
      const item = normalizeTaskDeadline(row, range);
      return item ? [item] : [];
    })],
  };
}
