import { redirect } from "next/navigation";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";
import { settingsRedirectTarget, type LegacySearchParams } from "@/lib/dashboard/settings-redirect";

// Billing moved into Settings. Creem still returns buyers here, so every
// query parameter is passed through unchanged.
export default async function LegacyBillingPage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  redirect(settingsRedirectTarget(getDashboardRoutedHref("billing"), await searchParams));
}
