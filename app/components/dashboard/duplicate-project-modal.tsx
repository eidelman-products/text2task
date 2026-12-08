"use client";

import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Dialog } from "@/app/components/ui/dialog";
import { Button, Card } from "@/app/components/ui/primitives";
import type { DuplicateProjectMatch } from "@/lib/tasks/project-duplicate-detection";
import { formatDuplicateProjectAmount, formatDuplicateProjectDeadline } from "./duplicate-project-view";
import "./extract/round-b.css";

type DuplicateProjectModalProps = {
  isOpen: boolean;
  duplicate: DuplicateProjectMatch | null;
  isSavingAnyway: boolean;
  onCancel: () => void;
  onSaveAnyway: () => void;
  onViewExisting?: () => void;
};

export default function DuplicateProjectModal({
  isOpen, duplicate, isSavingAnyway, onCancel, onSaveAnyway, onViewExisting,
}: DuplicateProjectModalProps) {
  const highMatch = duplicate?.confidence === "high";
  const score = Math.max(0, Math.min(Number(duplicate?.score) || 0, 100));

  return <Dialog open={isOpen && Boolean(duplicate)} onClose={onCancel} closeDisabled={isSavingAnyway}
    closeLabel="Close duplicate warning" title="Possible duplicate project found" className="tt-duplicate-dialog"
    description={highMatch ? "An existing project has very similar work. Check the saved details before continuing."
      : "Check whether this request belongs to the existing project."}
    footer={<>
      <Button variant="text" disabled={isSavingAnyway} onClick={onCancel}>Cancel</Button>
      <Button variant="secondary" disabled={isSavingAnyway} onClick={onViewExisting ?? onCancel}>View existing</Button>
      <Button loading={isSavingAnyway} onClick={onSaveAnyway}>{isSavingAnyway ? "Saving…" : "Save anyway"}</Button>
    </>}>
    {duplicate && <Card className="tt-round-b-stack">
      <div className="tt-round-b-actions">
        <ClientAvatar name={duplicate.client_name} />
        <strong dir="auto">{duplicate.client_name}</strong>
        <span className="tt-update-tag">{highMatch ? "High match" : "Possible match"} · {score}%</span>
      </div>
      {duplicate.contact_name && <p>Contact <bdi dir="auto">{duplicate.contact_name}</bdi></p>}
      <dl className="tt-duplicate-metrics">
        <div><dt>Budget</dt><dd><bdi dir="auto">{formatDuplicateProjectAmount(duplicate)}</bdi></dd></div>
        <div><dt>Due date</dt><dd><bdi dir="auto">{formatDuplicateProjectDeadline(duplicate)}</bdi></dd></div>
        <div><dt>Tasks</dt><dd>{duplicate.task_count}</dd></div>
        <div><dt>Matching tasks</dt><dd>{duplicate.matched_task_count}</dd></div>
      </dl>
      {duplicate.reason && <p dir="auto">{duplicate.reason}</p>}
      {duplicate.existing_tasks.length > 0 && <div>
        <h3 className="tt-heading">Saved tasks</h3>
        <ul>{duplicate.existing_tasks.slice(0, 5).map(task => <li dir="auto" key={task.id}>{task.task_title}</li>)}</ul>
      </div>}
    </Card>}
  </Dialog>;
}
