import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { SettingsShell } from "../settings-shell";
import { SupportSettings } from "./support-settings";

export default async function SupportSettingsPage() {
  const appUser = await requireDashboardUser();
  return (
    <SettingsShell email={appUser.email} plan={appUser.plan} active="support">
      <SupportSettings email={appUser.email} />
    </SettingsShell>
  );
}
