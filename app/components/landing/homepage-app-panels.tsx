import type { ReactNode } from "react";

/*
  Code-drawn stand-ins for product screenshots. They follow the real screens
  (Today, client update review, client page, calendar, files and history) and
  use made-up clients only. Each is replaced by a real screenshot once one is
  listed in lib/marketing/product-shots.ts.
*/

export function BrowserFrame({
  url,
  children,
  className,
}: Readonly<{ url: string; children: ReactNode; className?: string }>) {
  return (
    <div className={["mk-browser", className].filter(Boolean).join(" ")}>
      <div className="mk-browser-bar">
        <span className="mk-browser-dot" aria-hidden="true" />
        <span className="mk-browser-dot" aria-hidden="true" />
        <span className="mk-browser-dot" aria-hidden="true" />
        <span className="mk-browser-url">{url}</span>
      </div>
      <div className="mk-browser-body">{children}</div>
    </div>
  );
}

const ATTENTION = [
  {
    initials: "SC",
    title: "Sweet Corner Bakery: Homepage update",
    client: "Sweet Corner Bakery",
    status: "Due Friday",
    tone: "warning",
    done: 1,
    total: 3,
  },
  {
    initials: "CS",
    title: "Calm Studio: Logo revisions",
    client: "Calm Studio",
    status: "2 days overdue",
    tone: "danger",
    done: 0,
    total: 2,
  },
  {
    initials: "BT",
    title: "Bean There Café: Winter menu posts",
    client: "Bean There Café",
    status: "Waiting on client",
    tone: "violet",
    done: 2,
    total: 3,
  },
] as const;

export function TodayPanel({ compact = false }: Readonly<{ compact?: boolean }>) {
  return (
    <div className="mk-app" data-compact={compact || undefined}>
      <aside className="mk-app-side">
        <span className="mk-app-logo">Text2Task</span>
        <span className="mk-app-new">+ New request</span>
        <span className="mk-app-nav" data-active="">Today</span>
        <span className="mk-app-nav">Projects</span>
        <span className="mk-app-nav">Client updates</span>
        <span className="mk-app-nav">Calendar</span>
      </aside>
      <div className="mk-app-main">
        <div className="mk-app-greeting">
          <span className="mk-app-title">Hello, Dana</span>
          <span className="mk-app-muted">3 projects need attention · 1 overdue task</span>
        </div>
        <div className="mk-app-stats">
          <span className="mk-app-stat" data-tone="danger">
            <span>Overdue</span>
            <b>1</b>
            <span>1 task · $250 at risk</span>
          </span>
          <span className="mk-app-stat" data-tone="warning">
            <span>Next 7 days</span>
            <b>4</b>
            <span>4 tasks due soon</span>
          </span>
          <span className="mk-app-stat" data-tone="violet">
            <span>Waiting on client</span>
            <b>1</b>
            <span>1 reply pending</span>
          </span>
        </div>
        <div className="mk-app-card">
          <span className="mk-app-card-title">Needs attention</span>
          {ATTENTION.map((row) => (
            <span key={row.title} className="mk-app-row">
              <span className="mk-app-avatar">{row.initials}</span>
              <span className="mk-app-row-text">
                <b>{row.title}</b>
                <span>{row.client}</span>
              </span>
              <span className="mk-app-tag" data-tone={row.tone}>
                {row.status}
              </span>
              <span className="mk-app-progress" aria-hidden="true">
                <span style={{ width: `${(row.done / row.total) * 100}%` }} />
              </span>
              <span className="mk-app-count">
                {row.done}/{row.total}
              </span>
            </span>
          ))}
        </div>
        {compact ? null : (
          <div className="mk-app-split">
            <div className="mk-app-card">
              <span className="mk-app-card-title">New client messages</span>
              <span className="mk-app-message">
                <b>Maya · Sweet Corner Bakery</b>
                <span>Looks great! Can we also add the gift card page?</span>
              </span>
            </div>
            <div className="mk-app-card">
              <span className="mk-app-card-title">Pipeline</span>
              <span className="mk-app-muted">Active project budgets</span>
              <b className="mk-app-money">$2,340</b>
              <span className="mk-app-muted">5 active projects</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ClientUpdatePanel() {
  return (
    <div className="mk-app-sheet">
      <span className="mk-app-sheet-title">Client update · Sweet Corner Bakery</span>
      <span className="mk-app-quote">
        &ldquo;Can we add $135 for the menu photos? And please move the logo
        concepts to Monday.&rdquo;
      </span>
      <span className="mk-app-change">
        <span className="mk-app-check" aria-hidden="true" />
        Budget: $650 → $785 (+$135)
      </span>
      <span className="mk-app-change">
        <span className="mk-app-check" aria-hidden="true" />
        Logo concepts: Thu → Mon
      </span>
      <span className="mk-app-actions">
        <span className="mk-app-button" data-variant="ghost">Undo</span>
        <span className="mk-app-button">Apply 2 changes</span>
      </span>
    </div>
  );
}

export function ClientPagePanel() {
  return (
    <div className="mk-app-client">
      <div className="mk-app-client-page">
        <span className="mk-app-muted">Dana Lee Design</span>
        <span className="mk-app-sheet-title">Sweet Corner Bakery: Website updates</span>
        <span className="mk-app-muted">Last updated Dec 10</span>
        <span className="mk-app-pill">In progress</span>
        <span className="mk-app-box">
          <span className="mk-app-box-head">
            <span>Progress</span>
            <span>1 of 3 complete</span>
          </span>
          <span className="mk-app-progress" data-wide="" aria-hidden="true">
            <span style={{ width: "33%" }} />
          </span>
        </span>
        <span className="mk-app-box">
          <span className="mk-app-box-head">
            <span>Tasks</span>
          </span>
          <span className="mk-app-task">
            Replace homepage photo <em>Completed</em>
          </span>
          <span className="mk-app-task">
            Add holiday menu <em>Not started</em>
          </span>
          <span className="mk-app-task">
            Fix contact form <em>Not started</em>
          </span>
        </span>
        <span className="mk-app-box">
          <span className="mk-app-box-head">
            <span>Messages</span>
          </span>
          <span className="mk-app-field" />
          <span className="mk-app-button" data-align="start">Send message</span>
        </span>
      </div>
    </div>
  );
}

const CALENDAR_EVENTS: Readonly<Record<number, readonly [string, string]>> = {
  3: ["Logo concepts", "violet"],
  8: ["Holiday menu", "warning"],
  11: ["Homepage live", "danger"],
  15: ["Instagram posts", "success"],
  22: ["Roofing page", "brand"],
};

export function CalendarPanel() {
  return (
    <div className="mk-app-sheet">
      <span className="mk-app-cal-head">
        <span className="mk-app-sheet-title">December</span>
        <span className="mk-app-segment">
          <span data-active="">Month</span>
          <span>Week</span>
        </span>
      </span>
      <span className="mk-app-cal">
        {Array.from({ length: 28 }, (_, index) => {
          const day = index + 1;
          const event = CALENDAR_EVENTS[day];

          return (
            <span key={day} className="mk-app-day">
              <span>{day}</span>
              {event ? (
                <span className="mk-app-tag" data-tone={event[1]}>
                  {event[0]}
                </span>
              ) : null}
            </span>
          );
        })}
      </span>
    </div>
  );
}

export function FilesPanel() {
  return (
    <div className="mk-app-sheet">
      <span className="mk-app-sheet-title">Files and links · Homepage update</span>
      <span className="mk-app-drop">Drop files or paste a link</span>
      <span className="mk-app-file">
        holiday-menu.pdf
        <span className="mk-app-tag" data-tone="brand">Shared with client</span>
      </span>
      <span className="mk-app-file">
        hero-photo-final.jpg
        <span className="mk-app-muted">Image</span>
      </span>
      <span className="mk-app-file">
        Figma: homepage v2
        <span className="mk-app-muted">Link</span>
      </span>
      <span className="mk-app-file">
        Brand notes
        <span className="mk-app-muted">Note</span>
      </span>
    </div>
  );
}

export function HistoryPanel() {
  return (
    <div className="mk-app-sheet">
      <span className="mk-app-sheet-title">History · Homepage update</span>
      <span className="mk-app-event" data-tone="violet">
        <b>Client update applied</b> · Budget $650 → $785
        <span className="mk-app-muted">2 hours ago</span>
      </span>
      <span className="mk-app-event" data-tone="success">
        <b>Task completed</b> · Replace hero photo
        <span className="mk-app-muted">Yesterday</span>
      </span>
      <span className="mk-app-event" data-tone="brand">
        <b>Project created</b> from a WhatsApp message
        <span className="mk-app-muted">3 days ago</span>
      </span>
    </div>
  );
}
