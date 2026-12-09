import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { sharePinHeaderSchema, type SharePinHeader } from "./client-share-projection-contracts";
import type { ResolvedShareLink } from "./share-session-grant.server";

/** Read only after the caller has verified the secret or the returning browser's link grant. */
export async function readSharePinHeader(link: ResolvedShareLink): Promise<SharePinHeader | null> {
  const { data: presentation, error: linkError } = await supabaseAdmin
    .from("project_share_links")
    .select("title_visible, owner_display_name, expires_at")
    .eq("id", link.id)
    .eq("project_id", link.projectId)
    .eq("user_id", link.userId)
    .eq("state", "active")
    .is("revoked_at", null)
    .eq("configuration_version", link.configurationVersion)
    .eq("access_epoch", link.accessEpoch)
    .eq("pin_epoch", link.pinEpoch)
    .maybeSingle();

  if (linkError || !presentation ||
      (presentation.expires_at !== null && !(Date.parse(presentation.expires_at) > Date.now()))) {
    return null;
  }

  const { data: project, error: projectError } = await supabaseAdmin
    .from("projects")
    .select("title")
    .eq("id", link.projectId)
    .eq("user_id", link.userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (projectError || !project) return null;

  const header = sharePinHeaderSchema.safeParse({
    title: presentation.title_visible ? project.title : null,
    ownerDisplayName: presentation.owner_display_name,
  });
  return header.success ? header.data : null;
}
