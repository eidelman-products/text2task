import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";
import { parseDateOnly } from "@/lib/tasks/date-only";

const requestSchema = z.object({
  projectUpdateId: z.uuid(),
  sourceItemId: z.uuid().optional(),
  taskId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  date: z.string().refine((value) => Boolean(parseDateOnly(value))),
});
const editFields = "id,project_update_id,project_id,target_task_id,type,title,description,target_field,old_value,new_value,confidence,status,ai_reason,created_at";

export async function POST(request: NextRequest) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose a task and a valid date." }, { status: 400 });
  const { projectUpdateId, sourceItemId, taskId, date } = body.data;
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Sign in to review this update." }, { status: 401 });
  const { data: update } = await supabase.from("project_updates").select("project_id,status")
    .eq("user_id", user.id).eq("id", projectUpdateId).maybeSingle();
  if (!update) return NextResponse.json({ error: "Client update not found." }, { status: 404 });
  if (update.status !== "analyzed" && update.status !== "reviewed") {
    return NextResponse.json({ error: "This review is no longer open." }, { status: 409 });
  }
  const { data: task } = await supabase.from("tasks").select("id,task_title,deadline_text,deadline_date,projects!inner(id)")
    .eq("id", taskId).eq("project_id", update.project_id).eq("user_id", user.id)
    .is("deleted_at", null).eq("is_archived", false).is("projects.deleted_at", null).maybeSingle();
  if (!task) return NextResponse.json({ error: "Choose a task from this project." }, { status: 404 });

  let quote: string | null = null;
  if (sourceItemId) {
    const { data: item } = await supabase.from("project_update_items").select("target_field,description")
      .eq("user_id", user.id).eq("project_update_id", projectUpdateId).eq("id", sourceItemId)
      .eq("type", "needs_review").maybeSingle();
    if (!item || item.target_field === "client_identity") return NextResponse.json({ error: "This suggestion cannot be resolved as a date." }, { status: 409 });
    quote = item.description;
  }
  const { data: item, error: itemError } = await supabase.from("project_update_items").insert({
    user_id: user.id, project_update_id: projectUpdateId, project_id: update.project_id,
    type: "update_subtask", target_task_id: taskId, target_field: "deadline",
    title: task.task_title,
    description: quote, status: "suggested",
    old_value: { task_title: task.task_title, deadline_text: task.deadline_text, deadline_date: task.deadline_date },
    new_value: { deadline_text: date, deadline_date: date },
  }).select(editFields).single();
  if (itemError || !item) return NextResponse.json({ error: "Could not add the change to your review." }, { status: 409 });
  return NextResponse.json({ item });
}
