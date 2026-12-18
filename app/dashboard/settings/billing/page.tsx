import { Suspense } from "react";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";
import { SettingsShell } from "../settings-shell";
import { BillingSettings } from "./billing-settings";

export default async function BillingSettingsPage() {
  const appUser = await requireDashboardUser();
  return (
    <SettingsShell email={appUser.email} plan={appUser.plan} active="billing">
      <Suspense fallback={<p role="status" className="tt-settings-text">Loading your plan…</p>}><BillingSettings /></Suspense>
    </SettingsShell>
  );
}
