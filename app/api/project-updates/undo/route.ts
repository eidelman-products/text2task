import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

const inputSchema = z.object({ projectUpdateId: z.uuid() });
const resultSchema = z.object({ status: z.enum([
  "undone", "not_found", "unavailable", "expired", "project_changed", "client_changed", "task_changed", "task_has_later_work",
]) });
const messages = {
  not_found: "Client update not found.",
  unavailable: "Undo is unavailable for this update.",
  expired: "The 7-day Undo window has closed.",
  project_changed: "The project changed after this update. Its changes can’t be undone automatically.",
  client_changed: "The client details changed after this update. Its changes can’t be undone automatically.",
  task_changed: "A task changed after this update. Its changes can’t be undone automatically.",
  task_has_later_work: "A task added by this update has linked work. Its changes can’t be undone automatically.",
};

export async function POST(request: NextRequest) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid client update." }, { status: 400 });
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Sign in to undo this update." }, { status: 401 });
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const { data, error } = await supabaseAdmin.rpc("undo_project_update", {
    p_owner_id: user.id, p_update_id: parsed.data.projectUpdateId,
  });
  const result = resultSchema.safeParse(data);
  if (error || !result.success) return NextResponse.json({ error: "Could not undo the update." }, { status: 503 });
  const { status } = result.data;
  if (status === "undone") return NextResponse.json({ ok: true });
  return NextResponse.json({ error: messages[status] }, { status: status === "not_found" ? 404 : 409 });
}
