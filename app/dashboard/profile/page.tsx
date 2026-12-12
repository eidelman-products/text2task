import { redirect } from "next/navigation";
import { getDashboardRoutedHref } from "@/lib/dashboard/workspace-navigation";
import { settingsRedirectTarget, type LegacySearchParams } from "@/lib/dashboard/settings-redirect";

// The old Account center is now Settings › Account.
export default async function LegacyProfilePage({ searchParams }: { searchParams: Promise<LegacySearchParams> }) {
  redirect(settingsRedirectTarget(getDashboardRoutedHref("settings"), await searchParams));
}
