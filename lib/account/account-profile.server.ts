import "server-only";

import type { User } from "@supabase/supabase-js";
import { getAccountDisplayName } from "@/lib/dashboard/account-display-name";
import {
  BUSINESS_NAME_KEY,
  cleanShareOwnerName,
  getSavedShareOwnerName,
} from "@/lib/share/share-owner-name.server";
import type { AccountProfile } from "./account-profile";

const memberSinceFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export function buildAccountProfile(user: Pick<User, "email" | "created_at" | "app_metadata" | "user_metadata">): AccountProfile {
  const metadata: Record<string, unknown> = user.user_metadata ?? {};
  const email = user.email ?? "";
  const created = user.created_at ? new Date(user.created_at) : null;
  return {
    name: cleanShareOwnerName(metadata.full_name) ?? cleanShareOwnerName(metadata.name)
      ?? cleanShareOwnerName(metadata.display_name) ?? getAccountDisplayName(email),
    email,
    memberSince: created && !Number.isNaN(created.getTime()) ? memberSinceFormat.format(created) : null,
    // The provider the account was created with, not merely a linked identity.
    signedInWithGoogle: user.app_metadata?.provider === "google",
    businessName: cleanShareOwnerName(metadata[BUSINESS_NAME_KEY]) ?? getSavedShareOwnerName(metadata) ?? "",
  };
}
