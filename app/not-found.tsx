import type { Metadata } from "next";

import { HomeOrWorkspaceLink } from "@/app/components/recovery/home-or-workspace-link";
import { RecoveryScreen } from "@/app/components/recovery/recovery-screen";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <RecoveryScreen
      title="Page not found"
      lead="This page doesn't exist or has moved. Check the link, or start again from here."
      reference="Error code 404"
    >
      <HomeOrWorkspaceLink variant="primary" />
    </RecoveryScreen>
  );
}
