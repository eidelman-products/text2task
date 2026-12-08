import "server-only";
import { createClient } from "@/lib/supabase/server";
import { isClientShareEnabled } from "@/lib/share/share-availability.server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export function unreadClientMessages(supabase: Supabase, userId: string, head = false) {
  if (!isClientShareEnabled()) return null;
  return supabase.from("share_messages")
    .select("id,project_id,share_link_id,author_display_name,body,created_at,projects!inner(id,title,client_id,client_name)", { count: "exact", head })
    .eq("user_id", userId).eq("author_type", "client").eq("status", "new")
    .is("projects.deleted_at", null);
}
