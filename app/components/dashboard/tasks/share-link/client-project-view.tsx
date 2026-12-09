import type { CSSProperties, ReactNode } from "react";
import { ProgressBar, StatusPill } from "@/app/components/ui/primitives";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import "./share-redesign.css";

import type {
  ClientProjectProjection,
  ClientProjectStatus,
  ClientProjectTask,
} from "@/lib/share/client-share-projection-contracts";
import { resolveClientShareDirection } from "@/lib/share/client-share-direction";
import { dashboardColors, dashboardRadii, dashboardSpacing, dashboardTypography } from "../../ui/tokens";

/*
  Phase 2D -- the ONE reusable, purely presentational client-facing view.
  Reused unchanged by both the authenticated owner Preview (Phase 2D) and
  the future public /share route (Phase 3) -- this component receives
  ONLY the strict ClientProjectProjection contract. It has no knowledge
  of Project, ManagedShareLink, a project id, a user id, a share secret,
  raw Resources or raw subtasks, and no data-fetching of its own -- it
  cannot leak anything beyond what its caller already decided to hand it,
  because there is nothing else in scope to leak.

  Deliberately not SiteUpdate's construction-specific design, no
  financial cards, no dashboard chrome, no billing/account navigation.
*/

const STATUS_LABELS: Record<ClientProjectStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

const TASK_WORKFLOW_LABELS: Record<ClientProjectTask["workflowStatus"], string> = {
  not_started: "Not started",
  in_progress: "In progress",
  in_review: "In review",
  urgent: "Urgent",
  completed: "Completed",
  unknown: "Status unavailable",
};

// Client-visible task grouping comes from canonical workflow state plus
// the explicit waiting-for-feedback overlay. It intentionally does not
// read publicGroup, because persisted share_link_tasks.public_group can
// be stale historical compatibility data.
type TaskDisplayGroup =
  | "urgent"
  | "in_review"
  | "in_progress"
  | "waiting_for_feedback"
  | "completed"
  | "coming_up"
  | "unknown";

const TASK_DISPLAY_GROUP_ORDER: TaskDisplayGroup[] = [
  "urgent",
  "in_review",
  "in_progress",
  "waiting_for_feedback",
  "completed",
  "coming_up",
  "unknown",
];

const TASK_DISPLAY_GROUP_LABELS: Record<TaskDisplayGroup, string> = {
  urgent: "Urgent",
  in_review: "In review",
  in_progress: "In progress",
  waiting_for_feedback: "Waiting for your feedback",
  completed: "Completed",
  coming_up: "Coming up",
  unknown: "Status unavailable",
};

export type ClientProjectViewProps = {
  projection: ClientProjectProjection;
  children?: ReactNode;
  /**
   * PHASE 4C -- the current public share route's own publicId
   * (`/share/[publicId]`), needed only to construct the FILE-delivery
   * endpoint URL `/api/share/[publicId]/resources/[fileRef]`. Optional
   * and deliberately never defaulted/guessed: when absent (the owner's
   * own authenticated Preview modal, share-link-panel.tsx, which has no
   * public route of its own to derive this from and whose browser has
   * no Client Share session cookie to authorize that endpoint anyway),
   * FILE resources fall back to the original inert-label rendering
   * rather than presenting a link that would 401 for that specific
   * caller. Never a resourceId, shareLinkId, or any other internal
   * identifier -- this component still receives nothing beyond the
   * strict projection plus this one already-public route parameter.
   */
  publicId?: string;
};

/** Constructs the public file-delivery endpoint URL from ONLY the two
 * values that are already public/opaque: the current share route's own
 * publicId and the projection's own opaque fileRef for this resource.
 * Never a resourceId or any other internal identifier -- there is
 * nothing else this function could leak even by mistake, since it
 * receives nothing else. */
function buildShareFileUrl(publicId: string, fileRef: string): string {
  return `/api/share/${encodeURIComponent(publicId)}/resources/${encodeURIComponent(fileRef)}`;
}

export function ClientProjectView({ projection, publicId, children }: ClientProjectViewProps) {
  const groupedTasks = groupTasksByDisplayGroup(projection.tasks);
  const direction = resolveClientShareDirection(projection.contentDirection, projection.title, projection.tasks);

  return (
    <div className="tt-client-share" dir={direction} style={pageStyle}>
      <div style={columnStyle}>
        <header style={headerStyle}>
          {projection.ownerDisplayName && <p className="tt-client-share-owner"><bdi dir="auto">{projection.ownerDisplayName}</bdi></p>}
          {projection.title ? <h1 style={titleStyle}><bdi dir="auto">{projection.title}</bdi></h1> : null}
          {projection.subtitle ? <p style={subtitleStyle}><bdi dir="auto">{projection.subtitle}</bdi></p> : null}
          <ClientShareUpdatedDate lastUpdatedAt={projection.lastUpdatedAt ?? projection.latestUpdate?.publishedAt} />
          {projection.status || projection.targetDate || projection.budget ? (
            <div style={metaRowStyle}>
              {projection.status ? (
                <ClientShareStatus status={projection.status} />
              ) : null}
              {projection.targetDate ? (
                <DeadlineBadge deadline={projection.targetDate} completed={projection.status === "completed"} showCalendarDate />
              ) : null}
              {projection.budget && <span style={subtitleStyle}>Budget <bdi>{projection.budget}</bdi></span>}
            </div>
          ) : null}
        </header>

        {projection.progress ? (
          <section style={clientShareSectionStyle} aria-label="Progress">
            <div style={progressHeaderStyle}>
              <h2 style={clientShareSectionLabelStyle}>Progress</h2>
              <span style={progressCountStyle}>
                <bdi dir="ltr">{projection.progress.completed} of {projection.progress.total} complete</bdi>
              </span>
            </div>
            <ProgressBar label="Project progress" value={projection.progress.completed} max={projection.progress.total} showValue={false} />
          </section>
        ) : null}

        {projection.latestUpdate ? (
          <section style={clientShareSectionStyle} aria-label="Latest update">
            <h2 style={clientShareSectionLabelStyle}>Latest update</h2>
            <p style={updateBodyStyle}><bdi dir="auto">{projection.latestUpdate.body}</bdi></p>
          </section>
        ) : null}

        {projection.tasks.length > 0 ? (
          <section style={clientShareSectionStyle} aria-label="Tasks">
            <h2 style={clientShareSectionLabelStyle}>Tasks</h2>
            <div style={{ display: "grid", gap: dashboardSpacing[4] }}>
              {TASK_DISPLAY_GROUP_ORDER.filter((group) => groupedTasks[group].length > 0).map((group) => (
                <div key={group} style={{ display: "grid", gap: dashboardSpacing[2] }}>
                  <span style={groupLabelStyle}>{TASK_DISPLAY_GROUP_LABELS[group]}</span>
                  <ul style={taskListStyle}>
                    {groupedTasks[group].map((task, index) => (
                      <ClientShareTaskRow key={`${group}-${index}`} title={task.title} workflowStatus={task.workflowStatus}
                        dueDate={task.dueDate} waitingForClientFeedback={task.waitingForClientFeedback} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {projection.resources.length > 0 ? (
          <section style={clientShareSectionStyle} aria-label="Attachments">
            <h2 style={clientShareSectionLabelStyle}>Attachments</h2>
            <ul style={resourceListStyle}>
              {projection.resources.map((resource, index) => {
                if (resource.kind === "link") {
                  return (
                    <li key={index} style={resourceItemStyle}>
                      <a
                        className="tt-share-resource-link tt-focus"
                        href={resource.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        style={resourceLinkStyle}
                      >
                        <bdi dir="auto">{resource.label}</bdi>
                      </a>
                    </li>
                  );
                }

                if (resource.kind !== "file") {
                  // Exhaustive, not a catch-all `else`: the server-side
                  // projection can structurally never emit a "note" kind
                  // (assembleClientProjection excludes Note resources
                  // entirely -- there is no "note" member of this
                  // discriminated union at all), but this component does
                  // not additionally trust that as its only safeguard --
                  // any kind other than the two known ones renders
                  // nothing, rather than being silently coerced into the
                  // file branch below.
                  return null;
                }

                // FILE resource. A clickable "Open file"/"Download"
                // action only when this component was given a publicId
                // AND the projection gave this resource a real, non-empty
                // fileRef -- otherwise falls back to the exact original
                // inert-label rendering rather than ever constructing a
                // broken/empty href.
                const fileUrl =
                  publicId && resource.fileRef
                    ? buildShareFileUrl(publicId, resource.fileRef)
                    : null;

                return (
                  <li key={index} style={resourceItemStyle}>
                    <div style={resourceFileRowStyle}>
                      <bdi dir="auto" style={resourceFileStyle}>{resource.label}</bdi>
                      {fileUrl ? (
                        <a
                          className="tt-share-resource-link tt-focus"
                          href={fileUrl}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          style={resourceFileActionStyle}
                        >
                          {resource.canDownload ? "Download" : "Open file"}
                        </a>
                      ) : resource.canDownload ? (
                        <span style={mutedInlineStyle}>(downloadable)</span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {children}
        <footer style={footerStyle}>
          <bdi dir="ltr">Shared securely via Text2Task.</bdi>
          {publicId && <a href="/signup" className="tt-client-share-cta tt-focus">Try Text2Task free</a>}
        </footer>
      </div>
    </div>
  );
}

export function ClientShareStatus({ status }: { status: ClientProjectStatus }) {
  return <StatusPill status={status === "completed" ? "done" : status === "in_progress" ? "in-progress" : "not-started"}
    label={STATUS_LABELS[status]} />;
}

export function ClientShareUpdatedDate({ lastUpdatedAt }: { lastUpdatedAt?: string | null }) {
  const date = lastUpdatedAt ? new Date(lastUpdatedAt) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;

  return (
    <p className="tt-client-share-updated">
      <bdi dir="ltr">Last updated{" "}
        <time dateTime={date.toISOString()}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)}</time>
      </bdi>
    </p>
  );
}

export function ClientShareTaskRow({ title, workflowStatus, dueDate, waitingForClientFeedback }:
  Pick<ClientProjectTask, "title" | "workflowStatus" | "dueDate" | "waitingForClientFeedback">) {
  return (
    <li style={taskItemStyle}>
      <bdi dir="auto" style={taskTitleStyle}>{title}</bdi>
      <span className="tt-client-task-badges" style={taskBadgeRowStyle}>
        {dueDate && <DeadlineBadge deadline={dueDate} completed={workflowStatus === "completed"} showCalendarDate />}
        <span style={workflowBadgeStyle}>{TASK_WORKFLOW_LABELS[workflowStatus]}</span>
        {waitingForClientFeedback && <span style={feedbackBadgeStyle}>Feedback needed</span>}
      </span>
    </li>
  );
}

function taskDisplayGroup(task: ClientProjectTask): TaskDisplayGroup {
  if (task.workflowStatus === "completed") return "completed";
  if (task.waitingForClientFeedback) return "waiting_for_feedback";
  if (task.workflowStatus === "not_started") return "coming_up";
  return task.workflowStatus;
}

function groupTasksByDisplayGroup(
  tasks: ClientProjectTask[]
): Record<TaskDisplayGroup, ClientProjectTask[]> {
  const grouped: Record<TaskDisplayGroup, ClientProjectTask[]> = {
    urgent: [],
    in_review: [],
    in_progress: [],
    waiting_for_feedback: [],
    completed: [],
    coming_up: [],
    unknown: [],
  };
  for (const task of tasks) {
    grouped[taskDisplayGroup(task)].push(task);
  }
  return grouped;
}

const pageStyle: CSSProperties = {
  background: "var(--tt-bg)",
  minHeight: "100%",
  padding: `${dashboardSpacing[8]}px ${dashboardSpacing[4]}px`,
};

const columnStyle: CSSProperties = {
  width: "100%",
  maxWidth: 560,
  margin: "0 auto",
  display: "grid",
  gap: dashboardSpacing[6],
};

const headerStyle: CSSProperties = {
  display: "grid",
  gap: dashboardSpacing[2],
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size["2xl"],
  fontWeight: 600,
  color: dashboardColors.text.primary,
};

const subtitleStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size.md,
  color: dashboardColors.text.secondary,
};

const metaRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: dashboardSpacing[3],
  marginTop: dashboardSpacing[1],
};

export const clientShareSectionStyle: CSSProperties = {
  background: dashboardColors.background.surface,
  border: `1px solid ${dashboardColors.border.subtle}`,
  borderRadius: dashboardRadii.xl,
  padding: dashboardSpacing[5],
  display: "grid",
  gap: dashboardSpacing[3],
  minWidth: 0,
};

// Phase 7D -- promoted from a styled <span> to a real <h2> (see the
// accessibility audit's "section labels use non-heading elements"
// finding); `margin: 0` keeps the exact same visual spacing a heading
// element would otherwise add on top of this section's own `gap`-based
// layout.
export const clientShareSectionLabelStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size.md,
  fontWeight: 600,
  color: dashboardColors.text.muted,
};

const progressHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
};

const progressCountStyle: CSSProperties = {
  fontSize: dashboardTypography.size.sm,
  color: dashboardColors.text.secondary,
};

const updateBodyStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size.md,
  color: dashboardColors.text.secondary,
  whiteSpace: "pre-wrap",
};

const groupLabelStyle: CSSProperties = {
  fontSize: dashboardTypography.size.sm,
  fontWeight: dashboardTypography.weight.semibold,
  color: dashboardColors.text.primary,
};

const taskListStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: dashboardSpacing[2],
};

const taskItemStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: dashboardSpacing[2],
  padding: "8px 10px",
  borderRadius: dashboardRadii.lg,
  background: dashboardColors.background.surfaceMuted,
  fontSize: dashboardTypography.size.md,
  color: dashboardColors.text.primary,
};

// Phase 7D mobile hardening -- a long, unbroken task title (previously
// unguarded, unlike message bodies) could overflow taskItemStyle's fixed
// container at narrow widths; `minWidth: 0` lets this flex child actually
// shrink instead of forcing the row wider than its parent.
const taskTitleStyle: CSSProperties = {
  minWidth: 0,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const feedbackBadgeStyle: CSSProperties = {
  fontSize: dashboardTypography.size.xs,
  fontWeight: dashboardTypography.weight.semibold,
  color: dashboardColors.status.amber,
  whiteSpace: "nowrap",
};

const taskBadgeRowStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: dashboardSpacing[2],
};

const workflowBadgeStyle: CSSProperties = {
  fontSize: dashboardTypography.size.xs,
  fontWeight: dashboardTypography.weight.semibold,
  color: dashboardColors.text.secondary,
  whiteSpace: "nowrap",
};

const resourceListStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: dashboardSpacing[2],
};

const resourceItemStyle: CSSProperties = {
  padding: "8px 10px",
  borderRadius: dashboardRadii.lg,
  background: dashboardColors.background.surfaceMuted,
};

const resourceLinkStyle: CSSProperties = {
  color: dashboardColors.primary[700],
  fontWeight: dashboardTypography.weight.medium,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const resourceFileStyle: CSSProperties = {
  minWidth: 0,
  color: dashboardColors.text.primary,
  fontWeight: dashboardTypography.weight.medium,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const resourceFileRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: dashboardSpacing[3],
};

// Phase 7D mobile hardening -- flexShrink: 0 keeps the Open/Download
// action from being squeezed illegibly narrow when resourceFileStyle's
// label wraps onto multiple lines at narrow widths.
const resourceFileActionStyle: CSSProperties = {
  flexShrink: 0,
  color: dashboardColors.primary[700],
  fontWeight: dashboardTypography.weight.semibold,
  whiteSpace: "nowrap",
};

const mutedInlineStyle: CSSProperties = {
  color: dashboardColors.text.muted,
  fontWeight: dashboardTypography.weight.regular,
};

const footerStyle: CSSProperties = {
  textAlign: "center",
  fontSize: dashboardTypography.size.xs,
  color: dashboardColors.text.subtle,
  paddingTop: dashboardSpacing[4],
};
