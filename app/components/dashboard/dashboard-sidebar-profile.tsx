"use client";

import Image from "next/image";
import Link from "next/link";
import { AiActionsMeter } from "@/app/components/ui/ai-actions-meter";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import DashboardUserMenu from "./dashboard-user-menu";
import {
  getDashboardRoutedHref,
  getDashboardWorkspaceHref,
  getDashboardWorkspaceViewLabel,
  isRoutedDestinationActive,
  isWorkspaceViewActive,
  type DashboardActiveNavItem,
  type DashboardWorkspaceView,
} from "@/lib/dashboard/workspace-navigation";

type DashboardSidebarProfileProps = {
  email?: string;
  plan?: "free" | "pro";
  activeItem: DashboardActiveNavItem;
} & (
  | { mode: "workspace"; onWorkspaceViewChange: (view: DashboardWorkspaceView) => void }
  | { mode: "routed" }
);

const iconPaths = {
  extract: <path d="M12 5v14M5 12h14" />,
  dashboard: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  tasks: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 10v10" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
};

function NavigationIcon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      {iconPaths[name]}
    </svg>
  );
}

export default function DashboardSidebarProfile(props: DashboardSidebarProfileProps) {
  const { email, plan, activeItem } = props;
  const { summary, hasLoaded } = useAiUsageSummary();

  function renderView(view: DashboardWorkspaceView) {
    const active = isWorkspaceViewActive(activeItem, view);
    const className = view === "extract"
      ? "tt-shell-new-request tt-button tt-focus"
      : "tt-shell-nav-item tt-focus";
    const content = <><NavigationIcon name={view} />{getDashboardWorkspaceViewLabel(view)}</>;
    const variant = view === "extract" ? "primary" : undefined;

    if (props.mode === "workspace") {
      return (
        <button key={view} type="button" className={className} data-variant={variant} aria-current={active || undefined}
          onClick={() => props.onWorkspaceViewChange(view)}>
          {content}
        </button>
      );
    }
    return (
      <Link key={view} href={getDashboardWorkspaceHref(view)} className={className} data-variant={variant}
        aria-current={active ? "page" : undefined}>
        {content}
      </Link>
    );
  }

  return (
    <div className="tt-sidebar">
      <Image className="tt-sidebar-logo" src="/text2task-logo.png" alt="Text2Task" width={180} height={60} />
      {renderView("extract")}
      <nav className="tt-shell-nav" aria-label="Workspace navigation">
        {renderView("dashboard")}
        {renderView("tasks")}
        <Link
          href={getDashboardRoutedHref("calendar")}
          className="tt-shell-nav-item tt-focus"
          aria-current={isRoutedDestinationActive(activeItem, "calendar") ? "page" : undefined}
        >
          <NavigationIcon name="calendar" />Calendar
        </Link>
      </nav>
      <div className="tt-sidebar-bottom">
        <AiActionsMeter summary={summary} plan={plan} loading={!hasLoaded} />
        <DashboardUserMenu email={email} />
      </div>
    </div>
  );
}
