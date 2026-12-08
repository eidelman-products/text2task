"use client";

import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Card, Disclosure, Input, Select, Textarea } from "@/app/components/ui/primitives";
import { DeadlineBadge } from "@/app/components/ui/deadline-badge";
import { formatCalendarDate, parseStoredDeadline } from "@/lib/tasks/date-only";
import { formatProjectBudget } from "../projects/projects-model";
import type { PreviewProjectGroup, PreviewProjectPriority } from "../editable-preview-list";

export type ReviewProjectEdits = Partial<Pick<PreviewProjectGroup,
  "projectTitle" | "clientName" | "amount" | "deadline" | "deadlineDate" | "priority" |
  "contactName" | "client_phone" | "client_email" | "client_notes">>;

export function RequestReviewCard({ group, deadlineQuote, existingClient, omitted, onProject, onPriority,
  onToggleTask, onTaskTitle, onTaskDate }: {
  group: PreviewProjectGroup;
  deadlineQuote?: string | null;
  existingClient: boolean;
  omitted: ReadonlySet<string>;
  onProject: (edits: ReviewProjectEdits) => void;
  onPriority: (priority: PreviewProjectPriority) => void;
  onToggleTask: (id: string) => void;
  onTaskTitle: (index: number, title: string) => void;
  onTaskDate: (index: number, date: string) => void;
}) {
  const includedCount = group.items.filter(({ preview }) => !omitted.has(preview.previewId)).length;
  const projectDate = parseStoredDeadline(group.deadlineDate);

  return <Card className="tt-round-b-stack tt-request-review-card">
    <div className="tt-request-client"><ClientAvatar name={group.clientName} /><bdi dir="auto">{group.clientName}</bdi>
      {existingClient && <span className="tt-request-pack-best">Existing client</span>}</div>
    <Input label="Project name" value={group.projectTitle} maxLength={180}
      onChange={(event) => onProject({ projectTitle: event.target.value })} />
    {group.projectSummary && <p dir="auto">{group.projectSummary.match(/^.+?[.!?](?=\s|$)/u)?.[0] ?? group.projectSummary}</p>}
    <div className="tt-round-b-actions">
      <Disclosure label={<>
        {deadlineQuote ? "Deadline · please check" : "Deadline"}{" "}
        {deadlineQuote && projectDate ? <time dateTime={projectDate}>{formatCalendarDate(projectDate, "full")}</time> :
          <DeadlineBadge deadline={projectDate} emptyLabel="Set a deadline" />}
      </>}>
        <Input label="Project deadline" type="date" value={projectDate ?? ""}
          onChange={event => onProject({ deadlineDate: event.target.value, deadline: event.target.value })} />
      </Disclosure>
      {group.amount && <strong dir="auto">{formatProjectBudget({ project: { amount: group.amount }, tasks: [] })}</strong>}
      {group.priority && <span>{group.priority} priority</span>}
    </div>
    {deadlineQuote && <blockquote className="tt-request-quote" dir="auto">
      <strong>Please check the deadline.</strong> “{deadlineQuote}”
    </blockquote>}
    <Disclosure label="Edit project and client details">
      <div className="tt-request-fields">
        <Input label="Client" value={group.clientName} onChange={(event) => onProject({ clientName: event.target.value })} />
        <Input label="Budget" value={group.amount} onChange={(event) => onProject({ amount: event.target.value })} />
        <Select label="Priority" value={group.priority} onChange={(event) => {
          const { value } = event.target;
          if (value === "Low" || value === "Medium" || value === "High") onPriority(value);
        }}>
          {!group.priority && <option value="">Not specified</option>}
          <option>Low</option><option>Medium</option><option>High</option>
        </Select>
        <Input label="Contact" value={group.contactName} onChange={(event) => onProject({ contactName: event.target.value })} />
        <Input label="Email" type="email" value={group.client_email} onChange={(event) => onProject({ client_email: event.target.value })} />
        <Input label="Phone" type="tel" value={group.client_phone} onChange={(event) => onProject({ client_phone: event.target.value })} />
        <Textarea label="Notes" rows={2} value={group.client_notes} onChange={(event) => onProject({ client_notes: event.target.value })} />
      </div>
    </Disclosure>

    <h2 className="tt-heading">Tasks · {includedCount} selected</h2>
    {group.items.map(({ preview, originalIndex }) => {
      const selected = !omitted.has(preview.previewId);
      const date = parseStoredDeadline(preview.deadline_date);
      return <div className="tt-request-task" key={preview.previewId} data-omitted={!selected}>
        <label><input className="tt-focus" type="checkbox" checked={selected} onChange={() => onToggleTask(preview.previewId)} />
          <bdi dir="auto">{preview.task || "Untitled task"}</bdi></label>
        <div className="tt-request-fields">
          {date ? <DeadlineBadge deadline={date} /> : <span>No date</span>}
          <Disclosure label="Edit task">
            <div className="tt-round-b-stack">
              <Input label="Task name" value={preview.task} onChange={(event) => onTaskTitle(originalIndex, event.target.value)} />
              <Input type="date" label={"Date for " + (preview.task || "task")} value={date ?? ""}
                onChange={event => onTaskDate(originalIndex, event.target.value)} />
            </div>
          </Disclosure>
        </div>
      </div>;
    })}
  </Card>;
}
