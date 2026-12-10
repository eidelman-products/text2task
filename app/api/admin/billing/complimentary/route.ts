import { NextResponse } from "next/server";
import { z } from "zod";
import { isOwnerEmail } from "@/lib/auth/owner.server";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const input = z.strictObject({
  userId: z.uuid(),
  action: z.enum(["grant", "extend", "revoke", "convert"]),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email_confirmed_at || !isOwnerEmail(user.email)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }

  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid grant operation" }, { status: 400, headers });
  const { userId, action, expiresAt } = parsed.data;
  const result = await supabaseAdmin.rpc("change_complimentary_pro", {
    p_user_id: userId, p_actor_id: user.id, p_action: action, p_expires_at: expiresAt ?? null,
  });
  if (result.error) return NextResponse.json({ error: "Grant operation unavailable" }, { status: 503, headers });
  if (result.data !== true) return NextResponse.json({ error: "Grant operation was declined" }, { status: 409, headers });
  return NextResponse.json({ updated: true }, { headers });
}
