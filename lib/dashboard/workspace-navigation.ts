/**
 * Single source of truth for the dashboard's navigation concepts.
 *
 * Two distinct kinds of destination exist, deliberately kept as separate
 * types rather than one ambiguous string union:
 *
 * - `DashboardWorkspaceView` -- Today, New request, or Projects, rendered
 *   inside DashboardClient at `/dashboard`. The sidebar switches them in place.
 * - `DashboardRoutedDestination` -- a genuine Next.js route with its own
 *   URL, rendered outside DashboardClient (e.g. `/dashboard/calendar`).
 *
 * Pure module: no React, no Supabase, no side effects -- safe to import
 * from both server and client code, and independently testable.
 */

export type DashboardWorkspaceView = "dashboard" | "extract" | "tasks";

export const DASHBOARD_WORKSPACE_VIEWS: readonly DashboardWorkspaceView[] = [
  "dashboard",
  "extract",
  "tasks",
];

export const DEFAULT_DASHBOARD_WORKSPACE_VIEW: DashboardWorkspaceView = "dashboard";

/**
 * Dashboard destinations with their own routes.
 */
export type DashboardRoutedDestination = "calendar" | "settings" | "billing" | "support" | "client-updates";

/**
 * What the shared sidebar currently has selected -- either a workspace view
 * (when rendered inside DashboardClient) or a routed destination (when
 * rendered inside a routed shell like the Calendar page).
 */
export type DashboardActiveNavItem =
  | { kind: "workspace"; view: DashboardWorkspaceView }
  | { kind: "routed"; destination: DashboardRoutedDestination };

/**
 * Validates a raw, untrusted value (e.g. a URL search param) as a
 * `DashboardWorkspaceView`. Never throws; anything unrecognized safely
 * falls back to the default view.
 */
export function parseDashboardWorkspaceView(value: unknown): DashboardWorkspaceView {
  if (
    typeof value === "string" &&
    (DASHBOARD_WORKSPACE_VIEWS as readonly string[]).includes(value)
  ) {
    return value as DashboardWorkspaceView;
  }

  return DEFAULT_DASHBOARD_WORKSPACE_VIEW;
}

/**
 * The canonical `/dashboard` URL for a workspace view. The default view
 * omits the query parameter entirely, so `/dashboard` (no param) and
 * `/dashboard?view=dashboard` both resolve to the same canonical href.
 */
export function getDashboardWorkspaceHref(view: DashboardWorkspaceView): string {
  if (view === DEFAULT_DASHBOARD_WORKSPACE_VIEW) {
    return "/dashboard";
  }

  return `/dashboard?view=${view}`;
}

export type ProjectActivityEntry = { updateId?: string; messageId?: string; messageLinkId?: string };

export function getProjectPageHref(projectId: string | null, taskId?: number, activity: ProjectActivityEntry = {}) {
  const query = new URLSearchParams({ view: "tasks" });
  if (projectId) query.set("projectId", projectId);
  if (taskId !== undefined) query.set("taskId", String(taskId));
  if (activity.updateId) query.set("updateId", activity.updateId);
  if (activity.messageId) query.set("messageId", activity.messageId);
  if (activity.messageLinkId) query.set("messageLinkId", activity.messageLinkId);
  return `/dashboard?${query}`;
}

const ROUTED_DESTINATION_HREFS: Record<DashboardRoutedDestination, string> = {
  calendar: "/dashboard/calendar",
  settings: "/dashboard/settings",
  billing: "/dashboard/settings/billing",
  support: "/dashboard/settings/support",
  "client-updates": "/dashboard/client-updates",
};

export function getDashboardRoutedHref(destination: DashboardRoutedDestination): string {
  return ROUTED_DESTINATION_HREFS[destination];
}

const WORKSPACE_VIEW_LABELS: Record<DashboardWorkspaceView, string> = {
  dashboard: "Today",
  extract: "New request",
  tasks: "Projects",
};

export function getDashboardWorkspaceViewLabel(view: DashboardWorkspaceView): string {
  return WORKSPACE_VIEW_LABELS[view];
}

/** True when `activeItem` refers to exactly this workspace view. */
export function isWorkspaceViewActive(
  activeItem: DashboardActiveNavItem,
  view: DashboardWorkspaceView
): boolean {
  return activeItem.kind === "workspace" && activeItem.view === view;
}

/** True when `activeItem` refers to exactly this routed destination. */
export function isRoutedDestinationActive(
  activeItem: DashboardActiveNavItem,
  destination: DashboardRoutedDestination
): boolean {
  return activeItem.kind === "routed" && activeItem.destination === destination;
}
