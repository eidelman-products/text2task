"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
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
  updates: <path d="M4 4h16v12H9l-5 4V4Zm4 4h8m-8 4h6" />,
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
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void fetch("/api/dashboard/client-messages", { cache: "no-store", signal: controller.signal })
        .then(async response => {
          if (!response.ok) return;
          const data: unknown = await response.json();
          if (!controller.signal.aborted && data && typeof data === "object" && "count" in data &&
            typeof data.count === "number" && Number.isInteger(data.count) && data.count >= 0) setUnread(data.count);
        }).catch(() => undefined);
    };
    load();
    window.addEventListener("focus", load);
    window.addEventListener("tt:client-messages-changed", load);
    return () => {
      request?.abort();
      window.removeEventListener("focus", load);
      window.removeEventListener("tt:client-messages-changed", load);
    };
  }, []);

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
        <Link href={getDashboardRoutedHref("client-updates")} className="tt-shell-nav-item tt-focus"
          aria-current={isRoutedDestinationActive(activeItem, "client-updates") ? "page" : undefined}>
          <NavigationIcon name="updates" />Client updates
          {unread > 0 && <span className="tt-shell-unread" aria-label={unread + " unread client messages"}>{unread > 99 ? "99+" : unread}</span>}
        </Link>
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
