import { redirect } from "next/navigation";
import { buildAccountProfile } from "@/lib/account/account-profile.server";
import { ensureUser } from "@/lib/supabase/ensureUser";
import { createClient } from "@/lib/supabase/server";
import { AccountSettings } from "./account-settings";
import { SettingsShell } from "./settings-shell";

export default async function AccountSettingsPage() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email) redirect("/login");
  const appUser = await ensureUser({ id: user.id, email: user.email });

  return (
    <SettingsShell email={appUser.email} plan={appUser.plan} active="settings">
      <AccountSettings profile={buildAccountProfile(user)} />
    </SettingsShell>
  );
}
