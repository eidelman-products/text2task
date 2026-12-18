import type { CSSProperties, JSX, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import Link from "next/link";
import type {
  CalendarItem,
  ManualCalendarEventItem,
  CalendarDeadlineItem,
} from "@/lib/calendar/calendar-types";
import { formatTimeOnlyForDisplay } from "@/lib/calendar/time-only";
import { normalizeCanonicalTaskStatus } from "@/lib/tasks/canonical-task-status";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { getProjectPageHref } from "@/lib/dashboard/workspace-navigation";
import { formatCalendarDate } from "@/lib/tasks/date-only";
import { Button } from "@/app/components/ui/primitives";

export type CalendarAgendaItemEditCallback = (
  item: ManualCalendarEventItem,
  triggerElement: HTMLElement
) => void;

/**
 * Maximum characters of manual-event notes rendered before truncation.
 * Short/normal notes are never truncated -- only notes longer than this are
 * cut, with a trailing "…" appended.
 */
const NOTES_TRUNCATE_LENGTH = 400;

/**
 * This codebase's established completion convention (see
 * lib/tasks/get-dashboard-alerts.ts's `isDone` and
 * lib/tasks/get-deadline-ui.ts's `normalizedStatus === "done"` check): a
 * case-insensitive, trimmed comparison against "done".
 */
function truncateNotes(notes: string): string {
  if (notes.length <= NOTES_TRUNCATE_LENGTH) return notes;
  return `${notes.slice(0, NOTES_TRUNCATE_LENGTH)}…`;
}

/**
 * The primary action spans the agenda item. A linked manual event
 * keeps its Edit button available separately from the project link.
 */
export function CalendarAgendaItem({
  item,
  onEditEvent,
}: {
  item: CalendarItem;
  onEditEvent?: CalendarAgendaItemEditCallback;
}): JSX.Element {
  return (
    <li className={`tt-card tt-calendar-agenda-surface${item.kind !== "manual_event" || item.projectId || onEditEvent ? " tt-interactive-surface" : ""}`}
      >
      {item.kind !== "manual_event" ? (
        <ProjectDeadlineRow item={item} />
      ) : (
        <ManualEventRow item={item} onEditEvent={onEditEvent} />
      )}
    </li>
  );
}

/** Icon + small caption above a value -- e.g. a Project or Client row. Never a nested interactive element. */
function MetaRow({ icon, caption, value }: { icon: ReactNode; caption: string; value: string }): JSX.Element {
  return (
    <div style={metaRowStyle}>
      {icon}
      <span style={metaTextStackStyle}>
        <span style={metaCaptionStyle}>{caption}</span>
        <span style={metaValueStyle} dir="auto">{value}</span>
      </span>
    </div>
  );
}

function ProjectDeadlineRow({ item }: { item: CalendarDeadlineItem }): JSX.Element {
  const completed = normalizeCanonicalTaskStatus(item.status) === "done";

  return (
    <div style={rowStackStyle}>
      <div style={topRowStyle}>
        <span style={kindLabelStyle}>{item.kind === "task_deadline" ? "Task due date" : "Project deadline"}</span>
        {item.status !== null ? (
          <span style={completed ? completedStatusBadgeStyle : neutralStatusBadgeStyle}>{item.status}</span>
        ) : null}
      </div>

      <div
        dir="auto"
        style={{
          ...titleStyle,
          color: completed ? "var(--tt-text-3)" : "var(--tt-ink)",
          opacity: completed ? 0.72 : 1,
        }}
      >
        {item.title}
      </div>

      {item.clientName !== null ? <MetaRow icon={<ClientAvatar clientId={item.clientId} name={item.clientName} />} caption="Client" value={item.clientName} /> : null}
      {completed ? <time className="tt-deadline" dateTime={item.date}>{formatCalendarDate(item.date, "full")}</time>
        : <DeadlineBadge deadline={item.date} showCalendarDate />}

      {item.priority !== null || item.isOverdue ? (
        <div style={statusPillRowStyle}>
          {item.priority !== null ? (
            <span style={priorityPillStyle}>
              <FlagIcon />
              {item.priority} priority
            </span>
          ) : null}
          {item.isOverdue ? (
            <span style={overduePillStyle}>
              <ClockIcon />
              Overdue
            </span>
          ) : null}
        </div>
      ) : null}

      <div>
        <Link href={getProjectPageHref(item.projectId, item.kind === "task_deadline" ? item.taskId : undefined)}
          className="tt-focus tt-surface-target" style={linkStyle}>
          Open project
          <ExternalLinkIcon />
        </Link>
      </div>
    </div>
  );
}

function ManualEventRow({
  item,
  onEditEvent,
}: {
  item: ManualCalendarEventItem;
  onEditEvent?: CalendarAgendaItemEditCallback;
}): JSX.Element {
  const notes = item.notes && item.notes.length > 0 ? truncateNotes(item.notes) : null;

  function handleEditClick(event: ReactMouseEvent<HTMLButtonElement>) {
    onEditEvent?.(item, event.currentTarget);
  }

  return (
    <div style={rowStackStyle}>
      <div style={kindLabelStyle}>Manual event</div>

      <div style={titleStyle} dir="auto">{item.title}</div>

      {item.time !== null ? (
        <div style={metaRowStyle}>
          <ClockIcon />
          <span style={metaInlineValueStyle}>{formatTimeOnlyForDisplay(item.time)}</span>
        </div>
      ) : null}

      {item.projectTitle !== null ? <MetaRow icon={<FolderIcon />} caption="Project" value={item.projectTitle} /> : null}
      {item.projectId && <Link className="tt-focus tt-surface-target" href={getProjectPageHref(item.projectId)} style={linkStyle}>Open project</Link>}

      {item.clientName !== null ? <MetaRow icon={<BuildingIcon />} caption="Client" value={item.clientName} /> : null}

      {notes !== null ? <p style={notesStyle}>{notes}</p> : null}

      {onEditEvent ? (
        <div style={editButtonRowStyle}>
          <Button
            className={item.projectId ? "tt-surface-control" : "tt-surface-target"}
            type="button"
            variant="secondary"
            size="sm"
            style={editButtonStyle}
            aria-label={`Edit ${item.title}`}
            onClick={handleEditClick}
          >
            Edit
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const ICON_PROPS = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  style: { flexShrink: 0 },
};

function FolderIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function BuildingIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M9 8h1M9 12h1M9 16h1M14 8h1M14 12h1M14 16h1" />
    </svg>
  );
}

function FlagIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M5 3v18" />
      <path d="M5 4h11l-2 4 2 4H5" />
    </svg>
  );
}

function ClockIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}

function ExternalLinkIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS} width={14} height={14}>
      <path d="M7 17 17 7" />
      <path d="M9 7h8v8" />
    </svg>
  );
}

const rowStackStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  fontFamily: "var(--font-body), system-ui, sans-serif",
};

const topRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};

const kindLabelStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: "var(--tt-text-3)",
};

const titleStyle: CSSProperties = {
  fontFamily: "var(--font-heading), system-ui, sans-serif",
  fontSize: 16,
  fontWeight: 700,
  letterSpacing: "-0.01em",
  color: "var(--tt-ink)",
};

const metaRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  color: "var(--tt-text-2)",
};

const metaTextStackStyle: CSSProperties = {
  display: "grid",
  gap: 1,
  minWidth: 0,
};

const metaCaptionStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: "var(--tt-text-3)",
};

const metaValueStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--tt-text-2)",
};

const metaInlineValueStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 500,
  color: "var(--tt-text-2)",
};

const editButtonRowStyle: CSSProperties = {
  marginTop: 4,
};

const editButtonStyle: CSSProperties = {
  minHeight: 44,
};

const statusPillRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
  marginTop: 4,
};

const pillBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: `4px 8px`,
  borderRadius: "999px",
  fontSize: 12,
  fontWeight: 700,
};

const priorityPillStyle: CSSProperties = {
  ...pillBaseStyle,
  color: "var(--tt-warning-on-soft)",
  background: "var(--tt-warning-soft)",
};

const overduePillStyle: CSSProperties = {
  ...pillBaseStyle,
  color: "var(--tt-danger-on-soft)",
  background: "var(--tt-danger-soft)",
};

const statusBadgeBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: `3px 8px`,
  borderRadius: "999px",
  fontSize: 12,
  fontWeight: 700,
  flexShrink: 0,
};

const neutralStatusBadgeStyle: CSSProperties = {
  ...statusBadgeBaseStyle,
  color: "var(--tt-text-2)",
  background: "var(--tt-divider)",
};

const completedStatusBadgeStyle: CSSProperties = {
  ...statusBadgeBaseStyle,
  color: "var(--tt-success-on-soft)",
  background: "var(--tt-success-soft)",
};

const linkStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontSize: 13,
  fontWeight: 600,
  color: "var(--tt-brand-on-soft)",
};

const notesStyle: CSSProperties = {
  whiteSpace: "pre-line",
  fontSize: 13,
  fontWeight: 400,
  color: "var(--tt-text-2)",
  margin: 0,
};
