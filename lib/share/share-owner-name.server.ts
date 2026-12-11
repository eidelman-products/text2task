import "server-only";

import type { User } from "@supabase/supabase-js";
import type { createClient } from "@/lib/supabase/server";

const SHARE_OWNER_NAME_KEY = "share_owner_display_name";
// Settings › Account edits this key. It outranks every other metadata name,
// and a name saved on a link still outranks it.
export const BUSINESS_NAME_KEY = "business_name";

export function cleanShareOwnerName(value: unknown): string | undefined {
  return cleanName(value);
}

function cleanName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  const name = value.replace(/[\p{Cc}\p{Bidi_Control}\p{Cs}]/gu, "").trim();
  return name.slice(0, 120).replace(/\p{Cs}$/u, "").trim() || undefined;
}

export function getSavedShareOwnerName(metadata: Record<string, unknown> | undefined): string | undefined {
  return [
    metadata?.[BUSINESS_NAME_KEY],
    metadata?.company_name,
    metadata?.display_name,
    metadata?.full_name,
    metadata?.name,
    metadata?.[SHARE_OWNER_NAME_KEY],
  ]
    .map(cleanName)
    .find(Boolean);
}

export async function rememberPublishedShareOwnerName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: User,
  linkId: string,
  configurationVersion: number,
): Promise<void> {
  if (getSavedShareOwnerName(user.user_metadata)) return;

  try {
    const { data: link, error: linkError } = await supabase
      .from("project_share_links")
      .select("owner_display_name, expires_at")
      .eq("id", linkId)
      .eq("user_id", user.id)
      .eq("state", "active")
      .eq("configuration_version", configurationVersion)
      .is("revoked_at", null)
      .maybeSingle();
    if (linkError) throw linkError;
    if (!link || (link.expires_at !== null && !(Date.parse(link.expires_at) > Date.now()))) return;

    const name = cleanName(link.owner_display_name);
    if (!name) return;

    // Check fresh Auth metadata after the link write. The published link
    // remains usable if saving the account preference needs a retry.
    const { data: { user: current }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!current || current.id !== user.id || getSavedShareOwnerName(current.user_metadata)) return;

    const { error } = await supabase.auth.updateUser({ data: { [SHARE_OWNER_NAME_KEY]: name } });
    if (error) throw error;
  } catch {
    console.error("share_owner_name_default_save_failed");
  }
}
