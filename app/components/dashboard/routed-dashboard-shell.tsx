"use client";

import { useState, type ReactNode } from "react";
import DashboardShell from "./dashboard-shell";
import DashboardSidebarProfile from "./dashboard-sidebar-profile";
import type { DashboardRoutedDestination } from "@/lib/dashboard/workspace-navigation";

export default function RoutedDashboardShell({
  email,
  plan,
  activeDestination,
  activeLabel,
  children,
}: {
  email?: string;
  plan?: "free" | "pro";
  activeDestination: DashboardRoutedDestination;
  /** The mobile header's active-section label, e.g. "Calendar". */
  activeLabel: string;
  children: ReactNode;
}) {
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const sidebar = (
    <DashboardSidebarProfile
      email={email}
      plan={plan}
      mode="routed"
      activeItem={{ kind: "routed", destination: activeDestination }}
    />
  );

  return (
    <DashboardShell
      sidebar={sidebar}
      activeNavLabel={activeLabel}
      isMobileSidebarOpen={isMobileSidebarOpen}
      onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
      onCloseMobileSidebar={() => setIsMobileSidebarOpen(false)}
    >
      {children}
    </DashboardShell>
  );
}
