import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { readAllRows } from "@/lib/supabase/read-all-rows";

import type {
  ProjectTimelineEvent,
  ProjectUpdate,
  ProjectUpdateItem,
} from "@/lib/project-updates/project-update-types";

type ProjectUpdateHistoryEntry = {
  update: ProjectUpdate;
  items: ProjectUpdateItem[];
  timelineEvents: ProjectTimelineEvent[];
};

type ProjectUpdateHistoryResponse =
  | {
      ok: true;
      updates: ProjectUpdateHistoryEntry[];
      events: ProjectTimelineEvent[];
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

function getProjectIdFromRequest(request: Request): string | null {
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");

  if (!projectId || !projectId.trim()) {
    return null;
  }

  return projectId.trim();
}

export async function GET(request: Request) {
  const projectId = getProjectIdFromRequest(request);

  if (!projectId) {
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "INVALID_REQUEST",
        error: "Missing project id.",
      },
      { status: 400 }
    );
  }

  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "UNAUTHORIZED",
        error: "You must be signed in to view project update history.",
      },
      { status: 401 }
    );
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .single();

  if (projectError || !project) {
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "PROJECT_NOT_FOUND",
        error: "Project not found or you do not have access to it.",
      },
      { status: 404 }
    );
  }

  const updateQuery = supabase
    .from("project_updates")
    .select("*")
    .eq("project_id", projectId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false }).order("id");
  const itemQuery = supabase.from("project_update_items")
    .select("*").eq("project_id", projectId).eq("user_id", user.id)
    .order("created_at").order("id");
  const eventQuery = supabase.from("project_timeline_events")
    .select("*").eq("project_id", projectId).eq("user_id", user.id)
    .order("created_at", { ascending: false }).order("id");
  const [
    { data: updates, error: updatesError },
    { data: items, error: itemsError },
    { data: events, error: eventsError },
  ] = await Promise.all([
    readAllRows((from, to) => updateQuery.range(from, to)),
    readAllRows((from, to) => itemQuery.range(from, to)),
    readAllRows((from, to) => eventQuery.range(from, to)),
  ]);

  if (updatesError) {
    console.error("project_update_history_updates_failed");
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "PROJECT_UPDATE_HISTORY_FAILED",
        error: "Could not load project update history.",
      },
      { status: 500 }
    );
  }

  const updateRows = (updates ?? []) as ProjectUpdate[];

  if (itemsError) {
    console.error("project_update_history_items_failed");
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "PROJECT_UPDATE_HISTORY_FAILED",
        error: "Could not load project update items.",
      },
      { status: 500 }
    );
  }

  if (eventsError) {
    console.error("project_update_history_events_failed");
    return NextResponse.json<ProjectUpdateHistoryResponse>(
      {
        ok: false,
        code: "PROJECT_UPDATE_HISTORY_FAILED",
        error: "Could not load project update history.",
      },
      { status: 500 }
    );
  }

  const itemRows = (items ?? []) as ProjectUpdateItem[];
  const eventRows = (events ?? []) as ProjectTimelineEvent[];
  const itemsByUpdateId = new Map<string, ProjectUpdateItem[]>();
  const eventsByUpdateId = new Map<string, ProjectTimelineEvent[]>();

  itemRows.forEach((item) => {
    const current = itemsByUpdateId.get(item.project_update_id) ?? [];
    current.push(item);
    itemsByUpdateId.set(item.project_update_id, current);
  });

  eventRows.forEach((event) => {
    if (!event.source_update_id) return;

    const current = eventsByUpdateId.get(event.source_update_id) ?? [];
    current.push(event);
    eventsByUpdateId.set(event.source_update_id, current);
  });

  return NextResponse.json<ProjectUpdateHistoryResponse>({
    ok: true,
    updates: updateRows.map((update) => ({
      update,
      items: itemsByUpdateId.get(update.id) ?? [],
      timelineEvents: eventsByUpdateId.get(update.id) ?? [],
    })),
    events: eventRows,
  });
}
