import { createClient } from "@/lib/supabase/server";
import type { SenderDirectoryEntry } from "./project-update-sender";

import type {
  ExistingProjectUpdateContext,
  ProjectPrioritySource,
} from "@/lib/project-updates/project-update-types";

type LoadProjectUpdateContextResult =
  | {
      ok: true;
      userId: string;
      context: ExistingProjectUpdateContext;
      loadSenderDirectory?: () => Promise<SenderDirectoryEntry[]>;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

type ProjectRelationRow = Omit<
  ExistingProjectUpdateContext["project"],
  "priority_source"
> & {
  priority_source?: unknown;
  clients?: unknown;
};

type ClientRelationRow = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  contact_name: string | null;
};

type TaskRelationRow = {
  id: number;
  project_id: string;
  task_title: string | null;
  status: string | null;
  priority: string | null;
  deadline_text: string | null;
  deadline_date: string | null;
  amount: string | null;
  subtask_order: number | null;
  created_at: string | null;
  updated_at: string | null;
};

function getSingleRelation<T>(value: unknown): T | null {
  if (!value) {
    return null;
  }

  if (Array.isArray(value)) {
    return (value[0] as T | undefined) ?? null;
  }

  return value as T;
}

function normalizeClient(value: unknown): ExistingProjectUpdateContext["client"] {
  const client = getSingleRelation<ClientRelationRow>(value);

  if (!client?.id) {
    return null;
  }

  return {
    id: client.id,
    name: client.name ?? null,
    contactName: client.contact_name ?? null,
    phone: client.phone ?? null,
    email: client.email ?? null,
    notes: client.notes ?? null,
  };
}

function normalizeProjectPrioritySource(value: unknown): ProjectPrioritySource {
  if (
    value === "ai" ||
    value === "user" ||
    value === "storage_default" ||
    value === "unknown"
  ) {
    return value;
  }

  return "unknown";
}

function normalizeProject(
  project: ProjectRelationRow
): ExistingProjectUpdateContext["project"] {
  const prioritySource = normalizeProjectPrioritySource(project.priority_source);

  return {
    id: project.id,
    user_id: project.user_id,
    client_id: project.client_id ?? null,

    title: project.title ?? null,
    summary: project.summary ?? null,

    client_name: project.client_name ?? null,
    contact_name: project.contact_name ?? null,

    amount: project.amount ?? null,
    amount_value: project.amount_value ?? null,
    currency_code: project.currency_code ?? null,

    deadline_text: project.deadline_text ?? null,
    deadline_date: project.deadline_date ?? null,

    priority: prioritySource === "storage_default" ? null : project.priority ?? null,
    priority_source: prioritySource,
    status: project.status ?? null,

    created_at: project.created_at ?? null,
    updated_at: project.updated_at ?? null,
  };
}

function normalizeSubtask(task: TaskRelationRow): ExistingProjectUpdateContext["subtasks"][number] {
  return {
    id: task.id,
    project_id: task.project_id,
    task_title: task.task_title ?? null,
    status: task.status ?? null,
    priority: task.priority ?? null,
    deadline_text: task.deadline_text ?? null,
    deadline_date: task.deadline_date ?? null,
    amount: task.amount ?? null,
    subtask_order: task.subtask_order ?? null,
    created_at: task.created_at ?? null,
    updated_at: task.updated_at ?? null,
  };
}

type SenderClientRow = { id: string; name: string; contact_name: string | null };
type SenderProjectRow = { id: string; client_id: string | null; title: string | null; client_name: string | null; contact_name: string | null };
const DIRECTORY_PAGE_SIZE = 200;

async function readDirectoryPages<T extends { id: string }>(read: (after: string | undefined) => PromiseLike<{
  data: T[] | null; error: unknown;
}>) {
  const rows: T[] = [];
  let after: string | undefined;
  for (;;) {
    const { data, error } = await read(after);
    if (error || !data) throw new Error("Could not look up the update sender.");
    rows.push(...data);
    if (data.length < DIRECTORY_PAGE_SIZE) return rows;
    after = data.at(-1)?.id;
  }
}

async function readSenderDirectory(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<SenderDirectoryEntry[]> {
  const [clients, projects] = await Promise.all([
    readDirectoryPages<SenderClientRow>(after => {
      const query = supabase.from("clients").select("id, name, contact_name").eq("user_id", userId)
        .order("id").limit(DIRECTORY_PAGE_SIZE);
      return after ? query.gt("id", after) : query;
    }),
    readDirectoryPages<SenderProjectRow>(after => {
      const query = supabase.from("projects").select("id, client_id, title, client_name, contact_name").eq("user_id", userId)
        .is("deleted_at", null).order("id").limit(DIRECTORY_PAGE_SIZE);
      return after ? query.gt("id", after) : query;
    }),
  ]);
  const clientsById = new Map(clients.map(client => [client.id, client]));
  const linked = new Set(projects.map(project => project.client_id));
  return [
    ...projects.map(project => {
      const client = project.client_id ? clientsById.get(project.client_id) : undefined;
      return { clientId: project.client_id, organization: client?.name ?? project.client_name,
        contacts: [client?.contact_name ?? null, project.contact_name], projectId: project.id, projectTitle: project.title };
    }),
    ...clients.filter(client => !linked.has(client.id)).map(client => ({ clientId: client.id, organization: client.name,
      contacts: [client.contact_name], projectId: null, projectTitle: null })),
  ];
}

export async function loadProjectUpdateContext(
  projectId: string
): Promise<LoadProjectUpdateContextResult> {
  if (!projectId || typeof projectId !== "string") {
    return {
      ok: false,
      status: 400,
      error: "Missing project id.",
    };
  }

  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      ok: false,
      status: 401,
      error: "You must be signed in to load a project update context.",
    };
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select(
      `
      id,
      user_id,
      client_id,
      title,
      summary,
      client_name,
      contact_name,
      amount,
      amount_value,
      currency_code,
      deadline_text,
      deadline_date,
      priority,
      priority_source,
      status,
      created_at,
      updated_at,
      clients:clients (
        id,
        name,
        phone,
        email,
        notes,
        contact_name
      )
    `
    )
    .eq("id", projectId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .single();

  if (projectError || !project) {
    return {
      ok: false,
      status: 404,
      error: "Project not found or you do not have access to it.",
    };
  }

  const { data: subtasks, error: subtasksError } = await supabase
    .from("tasks")
    .select(
      `
      id,
      project_id,
      task_title,
      status,
      priority,
      deadline_text,
      deadline_date,
      amount,
      subtask_order,
      created_at,
      updated_at
    `
    )
    .eq("project_id", projectId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .order("subtask_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });

  if (subtasksError) {
    return {
      ok: false,
      status: 500,
      error: "Could not load project subtasks.",
    };
  }

  const typedProject = project as ProjectRelationRow;
  const typedSubtasks = (subtasks ?? []) as TaskRelationRow[];

  return {
    ok: true,
    userId: user.id,
    loadSenderDirectory: () => readSenderDirectory(supabase, user.id),
    context: {
      project: normalizeProject(typedProject),
      client: normalizeClient(typedProject.clients),
      subtasks: typedSubtasks.map(normalizeSubtask),
    },
  };
}
