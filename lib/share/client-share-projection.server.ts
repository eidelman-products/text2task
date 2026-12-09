import {
  isShareResourceInProject,
  SHARE_RESOURCE_ASSOCIATION_COLUMNS,
} from "@/lib/share/share-resource-association.server";
import "server-only";

import {
  isFileResource,
  isLinkResource,
  isNoteResource,
} from "@/app/components/dashboard/resources/resource-api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatProjectBudget, getProjectBudget } from "@/app/components/dashboard/projects/projects-model";
import { canonicalizeUuid } from "./share-contracts";
import { deriveShareFileRef } from "./share-file-ref.server";
import {
  clientProjectProjectionSchema,
  type ClientProjectProjection,
  type ClientProjectResource,
  type ClientProjectTask,
} from "./client-share-projection-contracts";
import {
  calculateClientShareProgress,
  deriveClientProjectStatus,
  deriveClientShareTaskPublicGroup,
  deriveClientShareTaskWorkflowStatus,
} from "./client-share-task-state";
import { getShareLinkManagementState } from "./share-links-repository.server";

/*
  Phase 2D -- the ONE server-built client-facing projection builder,
  reused unchanged by Phase 2D's owner Preview and (later) Phase 3's
  public route. Accepts a share-LINK id (trusted, already-authenticated
  context) -- never a raw browser-controlled project id -- exactly like
  every sibling Phase 2C route under /api/share-links/[id]/**.

  Data sources, and why each one is used the way it is:

  1. public.get_share_link_management_state (existing RPC, reused
     unmodified via the existing repository function) -- this already
     returns exactly the safe, durable, owner-curated data this
     projection needs: the three Phase 1C publication-intent flags,
     commentsEnabled/clientFacingSubtitle/contentDirection, the complete
     structured mappedTasks/mappedResources (Phase 2B's corrective
     migration), and the latest published update body. It is keyed by
     project_id, not link_id, so this function first resolves project_id
     from the link via one small, explicitly bounded, owner-scoped
     select against project_share_links -- the same table every Phase
     1B.3 RPC already verifies ownership against (`id = link_id and
     user_id = the caller`), just expressed here as a direct read
     through the RLS-bound client rather than a new RPC, since no new
     Client Share security-sensitive table is being touched. A revoked
     link is excluded by this same lookup's `state <> 'revoked'` filter,
     matching get_share_link_management_state's own structural exclusion
     of revoked links.

  2. public.projects / public.tasks / public.task_resources -- read via
     ordinary bounded `.select()` calls through the SAME RLS-bound
     client every other non-Client-Share dashboard read already uses for
     these tables (see lib/tasks/load-dashboard-tasks.server.ts,
     app/api/task-resources/route.ts) -- never `select("*")`, always an
     explicit column list, always additionally scoped by project_id and
     user_id as defense in depth alongside RLS. These three tables are
     NOT Client-Share-specific security-sensitive tables (unlike
     project_share_links and its siblings, which this feature's RPCs
     alone are permitted to touch per AGENTS.md rule 12), so no new RPC
     or migration is required or appropriate here.

  This function returns the SAME strict ClientProjectProjection shape
  regardless of caller -- Phase 2D's owner Preview route calls it after
  its own ownership verification; a future Phase 3 public route would
  call it after its own session-grant verification, passing the
  session-verified linkId. Neither caller's authorization model is
  hardcoded inside this function beyond the one owner-scoped project_id
  lookup in step 1, which itself is spelled out, not hidden.
*/

export type ClientSharePreviewErrorCode =
  | "UNAUTHORIZED"
  | "SHARE_LINK_NOT_FOUND"
  | "UNEXPECTED";

export type ClientSharePreviewResult =
  | { ok: true; data: ClientProjectProjection }
  | { ok: false; error: { code: ClientSharePreviewErrorCode } };

type SimpleQueryResult<T> = PromiseLike<{ data: T | null; error: unknown }>;

type EqChain<T> = {
  eq: (column: string, value: unknown) => EqChain<T>;
  neq: (column: string, value: unknown) => EqChain<T>;
  is: (column: string, value: null) => EqChain<T>;
  in: (column: string, values: readonly (string | number)[]) => EqChain<T>;
  maybeSingle: () => SimpleQueryResult<T>;
} & SimpleQueryResult<T[]>;

type ProjectionSupabaseLikeClient = {
  from: (table: string) => {
    select: (columns: string) => EqChain<Record<string, unknown>>;
  };
};

type LinkProjectRow = { project_id: string };
type ProjectRow = {
  title: string | null;
  status: string | null;
  deadline_date: string | null;
  amount?: string | null;
  amount_value?: number | null;
  currency_code?: string | null;
};
type TaskRow = { id: number; task_title: string | null };
type CanonicalTaskRow = TaskRow & {
  status?: string | null;
  completed_at?: string | null;
  is_archived?: boolean | null;
  subtask_order?: number | null;
  deadline_date?: string | null;
};
type ResourceRow = {
  id: string;
  url: string | null;
  storage_path: string | null;
  file_name: string | null;
  resource_type: string | null;
};

/**
 * The server-side external-URL security boundary for client-visible link
 * Resources. `task_resources.url` is owner-authored but not itself
 * schema-restricted to safe schemes at write time, and this projection is
 * the confidentiality/security boundary (AGENTS.md rule 1) -- so a
 * historical or otherwise malformed row (e.g. `javascript:`, `data:`,
 * `file:`, `vbscript:`, or a non-absolute string) must still fail closed
 * here, not merely be trusted because it once passed some other layer.
 * Parses with the platform `URL` constructor (never a regex/substring
 * check, which schemes like `\tjavascript:` or mixed-case `JaVaScRiPt:`
 * can trivially evade) and allowlists only `http:`/`https:`. No
 * normalization of an unsafe scheme is attempted -- an unsafe or
 * unparsable value returns `null`, and every caller below treats `null`
 * as "omit this resource entirely", never a fallback/stripped URL.
 */
const SAFE_EXTERNAL_URL_PROTOCOLS = new Set(["http:", "https:"]);

function toSafeExternalClientUrl(value: string | null): string | null {
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (!SAFE_EXTERNAL_URL_PROTOCOLS.has(parsed.protocol)) return null;
  return value;
}

function classifyResource(row: ResourceRow): "file" | "link" | "note" {
  if (isNoteResource(row)) return "note";
  if (isFileResource(row)) return "file";
  if (isLinkResource(row)) return "link";
  return "note";
}

/*
  Phase 3 refactor -- the shared strict-projection CORE, extracted
  unchanged in behavior from Phase 2D's single implementation. Every
  privacy rule (visibility gating, canonical task-state derivation for
  shared tasks, Note-Resource exclusion, http/https URL allowlist,
  fail-closed disappearance for an unresolved mapped task/Resource) lives
  in exactly ONE place, used by both callers below:

    authorized owner Preview (buildClientShareProjection)
                    \
                     -> assembleClientProjection -> ClientProjectProjection
                    /
    verified public session/grant (buildPublicClientShareProjection)

  This function performs no I/O -- both callers resolve their own rows
  first (through their own, differently-authorized data sources) and pass
  already-resolved values in. Neither caller's authorization model is
  hardcoded here.
*/

type LinkPublicationFields = {
  titleVisible: boolean;
  statusVisible: boolean;
  targetDateVisible: boolean;
  budgetVisible?: boolean;
  updatesVisible?: boolean;
  tasksVisible?: boolean;
  filesVisible?: boolean;
  ownerDisplayName?: string | null;
  activatedAt?: string | null;
  clientFacingSubtitle: string | null;
  contentDirection: "auto" | "ltr" | "rtl";
  commentsEnabled: boolean;
};

type MappedTaskInput = {
  subtaskId: string;
  publicGroup: ClientProjectTask["publicGroup"];
  waitingForClientFeedback: boolean;
};

type MappedResourceInput = {
  resourceId: string;
  publicLabel: string;
  canDownload: boolean;
};

type CurrentUpdateInput = { body: string; publishedAt: string } | null;

function assembleClientProjection(input: {
  shareLinkId: string;
  link: LinkPublicationFields;
  project: ProjectRow | null;
  mappedTasks: readonly MappedTaskInput[];
  mappedResources: readonly MappedResourceInput[];
  currentUpdate: CurrentUpdateInput;
  taskRowById: Map<number, CanonicalTaskRow>;
  resourceRowById: Map<string, ResourceRow>;
}): ClientSharePreviewResult {
  // Only mapped tasks are considered share-visible, but their mutable
  // workflow/completion state comes from the fresh canonical tasks row.
  // share_link_tasks.public_group is retained for configuration
  // compatibility, not used as workflow truth. A mapped task that no
  // longer resolves, or is archived, simply disappears from the
  // projection here -- fail-closed disappearance, never a placeholder.
  const tasks: ClientProjectTask[] = [];
  const projectedTaskStates: Array<{ status: string | null; completedAt: string | null }> = [];

  for (const mapped of input.link.tasksVisible === false ? [] : input.mappedTasks) {
    const row = input.taskRowById.get(Number(mapped.subtaskId));
    if (!row || row.is_archived) continue;
    const title =
      typeof row.task_title === "string" && row.task_title.trim().length > 0
        ? row.task_title
        : null;
    if (title === null) continue;

    const stateInput = {
      status: row.status ?? null,
      completedAt: row.completed_at ?? null,
      waitingForClientFeedback: mapped.waitingForClientFeedback,
    };

    tasks.push({
      title,
      publicGroup: deriveClientShareTaskPublicGroup(stateInput),
      workflowStatus: deriveClientShareTaskWorkflowStatus(stateInput),
      waitingForClientFeedback: mapped.waitingForClientFeedback,
      ...(input.link.targetDateVisible && row.deadline_date ? { dueDate: row.deadline_date } : {}),
    });
    projectedTaskStates.push({
      status: stateInput.status,
      completedAt: stateInput.completedAt,
    });
  }

  // Only the mapped Resources' safe display metadata -- share_link_resources
  // already stores the owner-authored publicLabel and canDownload; the
  // resolved task_resources row is used here ONLY to classify file-vs-link
  // (never to return storage_path/file_name/mime_type/size_bytes, per
  // AGENTS.md rule 4) and, for a link resource only, its owner-provided
  // external url, filtered through the http/https allowlist. A Note
  // Resource is excluded outright. A mapped Resource that no longer
  // resolves is simply left out by the caller -- fail-closed disappearance.
  const resources: ClientProjectResource[] = [];
  for (const mapped of input.link.filesVisible === false ? [] : input.mappedResources) {
    const row = input.resourceRowById.get(mapped.resourceId);
    if (!row) continue;

    const kind = classifyResource(row);
    if (kind === "note") continue;

    if (kind === "file") {
      resources.push({
        kind: "file",
        label: mapped.publicLabel,
        canDownload: mapped.canDownload,
        fileRef: deriveShareFileRef(input.shareLinkId, mapped.resourceId),
      });
    } else {
      const safeUrl = toSafeExternalClientUrl(row.url);
      if (safeUrl) {
        resources.push({ kind: "link", label: mapped.publicLabel, url: safeUrl });
      }
      // else: an unsafe scheme (javascript:/data:/file:/vbscript:/etc.) or
      // a malformed/non-absolute value -- fail closed, the resource is
      // omitted entirely, never exposed with a stripped or raw fallback
      // URL.
    }
  }

  const progress = calculateClientShareProgress(projectedTaskStates);
  const hasTaskProgress = tasks.some(({ workflowStatus, waitingForClientFeedback }) =>
    workflowStatus !== "unknown" && (workflowStatus !== "not_started" || waitingForClientFeedback)
  );
  const budgetInput = { project: input.project, tasks: [] };
  const showsBudget = input.link.budgetVisible && typeof getProjectBudget(budgetInput) !== "string";

  const latestUpdate = input.link.updatesVisible !== false && input.currentUpdate
    ? { body: input.currentUpdate.body, publishedAt: input.currentUpdate.publishedAt }
    : null;
  const lastUpdatedAt = latestUpdate?.publishedAt ?? input.link.activatedAt;
  const projection: ClientProjectProjection = {
    title: input.link.titleVisible ? input.project?.title ?? null : null,
    subtitle: input.link.clientFacingSubtitle,
    ...(input.link.ownerDisplayName ? { ownerDisplayName: input.link.ownerDisplayName } : {}),
    ...(lastUpdatedAt ? { lastUpdatedAt } : {}),
    ...(showsBudget ? { budget: formatProjectBudget(budgetInput) } : {}),
    status: input.link.statusVisible
      ? deriveClientProjectStatus(input.project?.status ?? null, hasTaskProgress)
      : null,
    targetDate: input.link.targetDateVisible ? input.project?.deadline_date ?? null : null,
    contentDirection: input.link.contentDirection,
    commentsEnabled: input.link.commentsEnabled,
    progress,
    latestUpdate,
    tasks,
    resources,
  };

  const parsed = clientProjectProjectionSchema.safeParse(projection);
  if (!parsed.success) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }

  return { ok: true, data: parsed.data };
}

export async function buildClientShareProjection<Client>(
  supabase: Client,
  input: { linkId: string; userId: string }
): Promise<ClientSharePreviewResult> {
  const client = supabase as unknown as ProjectionSupabaseLikeClient;
  const canonicalLinkId = canonicalizeUuid(input.linkId);

  // Step 1: resolve project_id from the link, owner-scoped, revoked
  // links excluded -- mirrors every Phase 1B.3 RPC's own
  // `where link.id = p_link_id and link.user_id = v_user_id` check,
  // expressed as a direct RLS-bound read since no new RPC is warranted
  // for a single-column lookup against an already-owner-readable table.
  const { data: linkRow, error: linkError } = await client
    .from("project_share_links")
    .select("project_id")
    .eq("id", canonicalLinkId)
    .eq("user_id", input.userId)
    .neq("state", "revoked")
    .maybeSingle();

  if (linkError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  if (!linkRow || typeof (linkRow as LinkProjectRow).project_id !== "string") {
    return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };
  }
  const projectId = (linkRow as LinkProjectRow).project_id;

  // Step 2: the existing, unmodified owner-read RPC -- already returns
  // exactly the durable, owner-curated fields this projection needs.
  const managementState = await getShareLinkManagementState(supabase, projectId);
  if (!managementState.ok) {
    return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };
  }
  const link = managementState.data.link;
  if (!link) {
    return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };
  }

  // Step 3: the project's title/status/target-date VALUES themselves --
  // read only now, bounded to exactly these three columns, scoped to
  // the owned non-deleted project. Whether each is actually INCLUDED in
  // the final projection is still gated below by the durable
  // titleVisible/statusVisible/targetDateVisible flags -- reading them
  // here does not by itself expose them.
  const { data: projectRow, error: projectError } = await client
    .from("projects")
    .select(link.budgetVisible ? "title, status, deadline_date, amount, amount_value, currency_code" : "title, status, deadline_date")
    .eq("id", projectId)
    .eq("user_id", input.userId)
    .is("deleted_at", null)
    .maybeSingle();

  if (projectError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const project = (projectRow as ProjectRow | null) ?? null;

  const mappedTasks: MappedTaskInput[] =
    "mappedTasks" in managementState.data ? managementState.data.mappedTasks : [];
  const taskIds = mappedTasks.map((t) => Number(t.subtaskId)).filter((id) => Number.isFinite(id));

  const taskRowById = new Map<number, CanonicalTaskRow>();
  if (taskIds.length > 0) {
    const { data: taskRows, error: taskError } = await client
      .from("tasks")
      .select("id, task_title, status, completed_at, is_archived, subtask_order" + (link.targetDateVisible ? ", deadline_date" : ""))
      .eq("project_id", projectId)
      .eq("user_id", input.userId)
      .is("deleted_at", null)
      .in("id", taskIds);

    if (taskError) {
      return { ok: false, error: { code: "UNEXPECTED" } };
    }
    for (const row of (taskRows as unknown as CanonicalTaskRow[] | null) ?? []) {
      if (typeof row.task_title === "string" && row.task_title.trim().length > 0) {
        taskRowById.set(row.id, row);
      }
    }
  }

  const mappedResources: MappedResourceInput[] =
    "mappedResources" in managementState.data ? managementState.data.mappedResources : [];
  const resourceIds = mappedResources.map((r) => r.resourceId);

  const resourceRowById = new Map<string, ResourceRow>();
  if (resourceIds.length > 0) {
    const { data: resourceRows, error: resourceError } = await client
      .from("task_resources")
      .select("id, url, storage_path, file_name, resource_type, " + SHARE_RESOURCE_ASSOCIATION_COLUMNS)
      .eq("user_id", input.userId)
      .in("id", resourceIds);

    if (resourceError) {
      return { ok: false, error: { code: "UNEXPECTED" } };
    }
    for (const row of (resourceRows as unknown as ResourceRow[] | null) ?? []) {
      if (isShareResourceInProject(row, input.userId, projectId)) {
        resourceRowById.set(row.id, row);
      }
    }
  }

  return assembleClientProjection({
    shareLinkId: canonicalLinkId,
    link,
    project,
    mappedTasks,
    mappedResources,
    currentUpdate:
      "currentUpdate" in managementState.data && managementState.data.currentUpdate
        ? {
            body: managementState.data.currentUpdate.body,
            publishedAt: managementState.data.currentUpdate.publishedAt,
          }
        : null,
    taskRowById,
    resourceRowById,
  });
}

/*
  Phase 3 -- the public, service-role-mediated counterpart of
  buildClientShareProjection. MUST be called only after the caller has
  already performed its own full session/grant verification
  (lib/share/share-session-grant.server.ts's verifyShareProjectionAuthorization)
  -- this function trusts shareLinkId/projectId/userId as already-proven
  inputs, exactly like the owner path trusts its own auth-verified linkId.
  It never calls the owner-authenticated get_share_link_management_state
  RPC (that RPC requires auth.uid(), which is null under the service-role
  key) -- instead it reads project_share_links/share_link_tasks/
  share_link_resources/share_link_updates directly via the service-role
  client, using explicit bounded column selects, each scoped by
  share_link_id/project_id/user_id, exactly as the Phase 3 rate-limit
  foundation's sibling migrations already grant
  (`grant select on table public.project_share_links/share_link_tasks/
  share_link_resources/share_link_updates to service_role`) -- no new RPC,
  no new migration, no weakened privilege.
*/

type PublicLinkFieldsRow = {
  expires_at: string | null;
  activated_at?: string | null;
  title_visible: boolean;
  status_visible: boolean;
  target_date_visible: boolean;
  budget_visible?: boolean;
  updates_visible?: boolean;
  tasks_visible?: boolean;
  files_visible?: boolean;
  owner_display_name?: string | null;
  client_facing_subtitle: string | null;
  content_direction: string;
  comments_enabled: boolean;
};

type TaskMappingRow = {
  subtask_id: string;
  public_group: string;
  waiting_for_client_feedback: boolean;
  display_order?: number | null;
};

type ResourceMappingRow = {
  resource_id: string;
  public_label: string;
  can_download: boolean;
};

type UpdateRow = { body: string; published_at: string };

export type ClientSharePublicProjectionInput = {
  shareLinkId: string;
  projectId: string;
  userId: string;
};

export async function buildPublicClientShareProjection(
  input: ClientSharePublicProjectionInput
): Promise<ClientSharePreviewResult> {
  const client = supabaseAdmin as unknown as ProjectionSupabaseLikeClient;
  const shareLinkId = canonicalizeUuid(input.shareLinkId);
  const projectId = canonicalizeUuid(input.projectId);

  const { data: linkRow, error: linkError } = await client
    .from("project_share_links")
    .select(
      "expires_at, activated_at, title_visible, status_visible, target_date_visible, client_facing_subtitle, content_direction, comments_enabled, budget_visible, updates_visible, tasks_visible, files_visible, owner_display_name"
    )
    .eq("id", shareLinkId)
    .eq("user_id", input.userId)
    .eq("project_id", projectId)
    .eq("state", "active")
    .is("revoked_at", null)
    .maybeSingle();

  if (linkError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  if (!linkRow) {
    return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };
  }
  const linkFields = linkRow as unknown as PublicLinkFieldsRow;
  if (linkFields.expires_at && !(Date.parse(linkFields.expires_at) > Date.now())) {
    return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };
  }
  const link: LinkPublicationFields = {
    titleVisible: linkFields.title_visible,
    statusVisible: linkFields.status_visible,
    targetDateVisible: linkFields.target_date_visible,
    budgetVisible: linkFields.budget_visible,
    updatesVisible: linkFields.updates_visible,
    tasksVisible: linkFields.tasks_visible,
    filesVisible: linkFields.files_visible,
    ownerDisplayName: linkFields.owner_display_name,
    activatedAt: linkFields.activated_at,
    clientFacingSubtitle: linkFields.client_facing_subtitle,
    contentDirection: linkFields.content_direction as LinkPublicationFields["contentDirection"],
    commentsEnabled: linkFields.comments_enabled,
  };

  const { data: taskMappingRows, error: taskMappingError } = link.tasksVisible === false ? { data: null, error: null } : await client
    .from("share_link_tasks")
    .select("subtask_id, public_group, waiting_for_client_feedback, display_order")
    .eq("share_link_id", shareLinkId)
    .eq("user_id", input.userId);

  if (taskMappingError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const mappedTasks: MappedTaskInput[] = (
    (taskMappingRows as unknown as TaskMappingRow[] | null) ?? []
  )
    .slice()
    .sort((a, b) => {
      const orderA = typeof a.display_order === "number" ? a.display_order : Number.MAX_SAFE_INTEGER;
      const orderB = typeof b.display_order === "number" ? b.display_order : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return Number(a.subtask_id) - Number(b.subtask_id);
    })
    .map((row) => ({
      subtaskId: String(row.subtask_id),
      publicGroup: row.public_group as ClientProjectTask["publicGroup"],
      waitingForClientFeedback: row.waiting_for_client_feedback,
    }));

  const { data: resourceMappingRows, error: resourceMappingError } = link.filesVisible === false ? { data: null, error: null } : await client
    .from("share_link_resources")
    .select("resource_id, public_label, can_download")
    .eq("share_link_id", shareLinkId)
    .eq("user_id", input.userId);

  if (resourceMappingError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const mappedResources: MappedResourceInput[] = (
    (resourceMappingRows as unknown as ResourceMappingRow[] | null) ?? []
  ).map((row) => ({
    resourceId: row.resource_id,
    publicLabel: row.public_label,
    canDownload: row.can_download,
  }));

  const { data: updateRow, error: updateError } = link.updatesVisible === false ? { data: null, error: null } : await client
    .from("share_link_updates")
    .select("body, published_at")
    .eq("share_link_id", shareLinkId)
    .eq("user_id", input.userId)
    .eq("is_current", true)
    .maybeSingle();

  if (updateError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const currentUpdate: CurrentUpdateInput = updateRow
    ? {
        body: (updateRow as unknown as UpdateRow).body,
        publishedAt: (updateRow as unknown as UpdateRow).published_at,
      }
    : null;

  const { data: projectRow, error: projectError } = await client
    .from("projects")
    .select(link.budgetVisible ? "title, status, deadline_date, amount, amount_value, currency_code" : "title, status, deadline_date")
    .eq("id", projectId)
    .eq("user_id", input.userId)
    .is("deleted_at", null)
    .maybeSingle();

  if (projectError) {
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const project = (projectRow as ProjectRow | null) ?? null;
  if (!project) return { ok: false, error: { code: "SHARE_LINK_NOT_FOUND" } };

  const taskIds = mappedTasks.map((t) => Number(t.subtaskId)).filter((id) => Number.isFinite(id));
  const taskRowById = new Map<number, CanonicalTaskRow>();
  if (taskIds.length > 0) {
    const { data: taskRows, error: taskError } = await client
      .from("tasks")
      .select("id, task_title, status, completed_at, is_archived, subtask_order" + (link.targetDateVisible ? ", deadline_date" : ""))
      .eq("project_id", projectId)
      .eq("user_id", input.userId)
      .is("deleted_at", null)
      .in("id", taskIds);

    if (taskError) {
      return { ok: false, error: { code: "UNEXPECTED" } };
    }
    for (const row of (taskRows as unknown as CanonicalTaskRow[] | null) ?? []) {
      if (typeof row.task_title === "string" && row.task_title.trim().length > 0) {
        taskRowById.set(row.id, row);
      }
    }
  }

  const resourceIds = mappedResources.map((r) => r.resourceId);
  const resourceRowById = new Map<string, ResourceRow>();
  if (resourceIds.length > 0) {
    const { data: resourceRows, error: resourceError } = await client
      .from("task_resources")
      .select("id, url, storage_path, file_name, resource_type, " + SHARE_RESOURCE_ASSOCIATION_COLUMNS)
      .eq("user_id", input.userId)
      .in("id", resourceIds);

    if (resourceError) {
      return { ok: false, error: { code: "UNEXPECTED" } };
    }
    for (const row of (resourceRows as unknown as ResourceRow[] | null) ?? []) {
      if (isShareResourceInProject(row, input.userId, projectId)) {
        resourceRowById.set(row.id, row);
      }
    }
  }

  return assembleClientProjection({
    shareLinkId,
    link,
    project,
    mappedTasks,
    mappedResources,
    currentUpdate,
    taskRowById,
    resourceRowById,
  });
}
