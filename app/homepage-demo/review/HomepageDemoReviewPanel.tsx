import Link from "next/link";
import type { ReactNode } from "react";

import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Card } from "@/app/components/ui/primitives";
import {
  displayDeadline,
  draftDeadline,
  formatBudget,
  type HomepageDemoPublicReviewDraft,
} from "@/lib/homepage-demo/draft-display";
import styles from "./homepage-demo-review.module.css";

type Props = {
  draft: HomepageDemoPublicReviewDraft;
  minutes: number | null;
  actions: ReactNode;
};

export default function HomepageDemoReviewPanel({ draft, minutes, actions }: Props) {
  const budget = formatBudget(draft);
  const deadline = draftDeadline(draft);
  const tasks = draft.subtasks;
  const missing = <span className={styles.missing}>Not mentioned</span>;
  const summary = [
    deadline.label && (deadline.task ? "Task due " : "Due ") + deadline.label,
    budget,
  ].filter(Boolean).join(" · ");
  const needsCheck = deadline.quote || tasks.some(task => displayDeadline(task).quote);

  return (
    <>
      <div className={styles.intro}>
        <div>
          <Link href="/#homepage-live-demo" prefetch={false}>← Back to the demo</Link>
          <h1>Your project draft is ready</h1>
          <p>This is what Text2Task found in the message. Save it to your free workspace to keep it and edit anything.</p>
        </div>
        <span className={styles.badge}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
          </svg>
          Drafted by AI{minutes !== null && <> · preview expires in {minutes} min</>}
        </span>
      </div>

      <div className={styles.columns}>
        <div className={styles.details}>
          <Card className={styles.project}>
            <span>Project</span>
            <h2 dir="auto">{draft.title}</h2>
            {draft.summary && <p dir="auto">{draft.summary}</p>}
            <dl className={styles.fields}>
              <div>
                <dt>Client</dt>
                <dd>{draft.clientName ? <><ClientAvatar name={draft.clientName} /><bdi>{draft.clientName}</bdi></> : missing}</dd>
              </div>
              <div><dt>Budget</dt><dd>{budget ?? missing}</dd></div>
              <div className={deadline.quote ? styles.check : undefined}>
                <dt>Deadline{deadline.quote && " · please check"}</dt>
                <dd>{deadline.label ?? missing}</dd>
                {deadline.quote && <dd className={styles.source}>from “<bdi>{deadline.quote}</bdi>”</dd>}
                {deadline.task && <dd className={styles.source}>For <bdi>{deadline.task}</bdi></dd>}
              </div>
              <div><dt>Priority</dt><dd>{draft.priority ?? missing}</dd></div>
            </dl>
          </Card>

          <Card className={styles.tasks}>
            <div>
              <h2>Tasks <span>{tasks.length}</span></h2>
              <span>You can edit tasks after saving</span>
            </div>
            <ul>
              {tasks.map(task => {
                const due = displayDeadline(task);
                return (
                  <li key={task.order}>
                    <span className={styles.tick} aria-hidden="true">✓</span>
                    <bdi>{task.task}</bdi>
                    {due.label && <span className={due.quote ? styles.caution : styles.taskDate}>
                      {due.label}{due.quote && " · please check"}
                      {due.quote && !deadline.task && <> · from “<bdi>{due.quote}</bdi>”</>}
                    </span>}
                  </li>
                );
              })}
            </ul>
          </Card>

          <dl className={styles.contacts + " tt-card"}>
            {[
              ["Contact", draft.contactName],
              ["Email", draft.clientEmail],
              ["Phone", draft.clientPhone],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd dir="auto">{value ?? <span className={styles.missing}>Not in the message</span>}</dd>
              </div>
            ))}
            {draft.clientNotes && <div className={styles.notes}><dt>Notes</dt><dd dir="auto">{draft.clientNotes}</dd></div>}
          </dl>
        </div>

        <aside className={styles.save + " tt-card"}>
          <h2>Save it to your workspace</h2>
          <ul>
            <li>1 project{draft.clientName && <> for <bdi>{draft.clientName}</bdi></>}</li>
            <li>{tasks.length} {tasks.length === 1 ? "task" : "tasks"}</li>
            {summary && <li>{summary}</li>}
          </ul>
          {needsCheck && <p className={styles.caution}>Check the deadline after saving.
            {deadline.quote && <> “<bdi>{deadline.quote}</bdi>” may have more than one meaning.</>}
          </p>}
          {actions}
        </aside>
      </div>
    </>
  );
}
