"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Button, Card, Disclosure, Input, Select, Textarea } from "@/app/components/ui/primitives";
import { formatCalendarDate, parseDateOnly, parseStoredDeadline, type DateOnly } from "@/lib/tasks/date-only";
import { parseAmount } from "@/lib/tasks/parse-amount";
import { formatProjectBudget } from "../projects/projects-model";
import type { PreviewProjectGroup, PreviewProjectPriority } from "../editable-preview-list";
import { DesignDateDialog } from "../ui/calendar/date-field";
import { fieldKey, taskFieldKey, type ReviewEvidence } from "./review-evidence";
import { focusMatchingField, type ConnectReviewField } from "./request-review-source";

export type ReviewProjectEdits = Partial<Pick<PreviewProjectGroup,
  "projectTitle" | "clientName" | "amount" | "deadline" | "deadlineDate" | "priority" |
  "contactName" | "client_phone" | "client_email" | "client_notes">> & {
  confirmedClient?: string;
  newClient?: boolean;
};

type DateTarget = { taskIndex?: number; name: string; value: DateOnly | null };

function InlineName({ label, value, onSave, className, fallback }: {
  label: string;
  value: string;
  onSave: (value: string) => void;
  className?: string;
  fallback: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);

  function finish(save: boolean, focus: boolean) {
    if (save) onSave(draft.trim());
    setEditing(false);
    if (focus) requestAnimationFrame(() => trigger.current?.focus());
  }

  return editing ? <Input label={label} hideLabel value={draft} maxLength={label === "Project name" ? 180 : 500}
    ref={input}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => finish(true, false)}
    onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        finish(event.key === "Enter", true);
      }
    }} /> :
    <Button ref={trigger} variant="text" size="sm" className={className} aria-label={"Edit " + label.toLowerCase() + ": " + (value || fallback)}
      onClick={() => { setDraft(value); setEditing(true); }}>
      <bdi dir="auto">{value || fallback}</bdi>
    </Button>;
}

function BudgetEditor({ value, onSave, onCancel }: { value: string; onSave: (value: string) => void; onCancel: () => void }) {
  const previous = parseAmount(value);
  const [amount, setAmount] = useState(previous.amountValue === null ? "" : String(previous.amountValue));
  const [currency, setCurrency] = useState(previous.currencyCode || (value ? "none" : ""));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const parsed = parseAmount(amount);
  const validAmount = parsed.amountValue !== null && parsed.currencyCode === null;
  const valid = !amount.trim() || (validAmount && currency);
  return <form className="tt-review-budget-form" aria-label="Edit budget"
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onCancel(); } }}
    onSubmit={(event) => {
      event.preventDefault();
      if (valid) onSave(validAmount ? String(parsed.amountValue) + (currency === "none" ? "" : " " + currency) : "");
    }}>
    <Input label="Budget amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} ref={input} />
    <Select label="Budget currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
      <option value="">Choose currency</option>
      <option value="USD">USD</option><option value="ILS">ILS</option><option value="EUR">EUR</option><option value="GBP">GBP</option>
      <option value="none">No currency</option>
    </Select>
    <div className="tt-round-b-actions">
      <Button type="submit" variant="secondary" size="sm" disabled={!valid}>Set budget</Button>
      <Button variant="text" size="sm" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function Decision({ title, quotes = [], children }: { title: string; quotes?: string[]; children: ReactNode }) {
  const id = useId();
  return <div className="tt-review-decision" role="group" aria-labelledby={id}>
    <h3 className="tt-heading" id={id} dir="auto">{title}</h3>
    {quotes.map((quote) => <blockquote dir="auto" key={quote}>“{quote}”</blockquote>)}
    <div className="tt-round-b-actions">{children}</div>
  </div>;
}

function DeadlineDecision({ name, contact, quotes, choices, onPick, onOther }: {
  name: string;
  contact?: string;
  quotes: string[];
  choices: string[];
  onPick: (value: DateOnly) => void;
  onOther: () => void;
}) {
  const weekday = quotes.join(" ").match(/\bnext\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/iu)?.[1];
  const title = name === "Project deadline"
    ? weekday ? "Which " + weekday[0].toUpperCase() + weekday.slice(1).toLowerCase() + " did " + (contact || "the client") + " mean?" :
      "Which project deadline did the client mean?"
    : "When is " + name + " due?";
  return <Decision title={title} quotes={quotes}>
    {choices.flatMap((choice) => {
      const date = parseDateOnly(choice);
      return date ? [<Button key={date} variant="secondary" size="sm" onClick={() => onPick(date)}>
        {formatCalendarDate(date, "full")}
      </Button>] : [];
    })}
    <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={onOther}>Other date</Button>
  </Decision>;
}

export function RequestReviewCard({ group, evidence, clientMatch, confirmedClient, newClient, existingNameTaken, omitted, connect,
  onProject, onPriority, onToggleTask, onTaskTitle, onTaskDate, onApplyToTasks }: {
  group: PreviewProjectGroup;
  evidence: ReviewEvidence;
  clientMatch?: { name: string; id?: string; contactName?: string };
  confirmedClient?: string;
  newClient?: boolean;
  existingNameTaken: boolean;
  omitted: ReadonlySet<string>;
  connect: ConnectReviewField;
  onProject: (edits: ReviewProjectEdits) => void;
  onPriority: (priority: PreviewProjectPriority) => void;
  onToggleTask: (id: string) => void;
  onTaskTitle: (index: number, title: string) => void;
  onTaskDate: (index: number, date: string) => void;
  onApplyToTasks: (date: DateOnly) => void;
}) {
  const [editingBudget, setEditingBudget] = useState(false);
  const [dateTarget, setDateTarget] = useState<DateTarget | null>(null);
  const [showDatePropagation, setShowDatePropagation] = useState(false);
  const [dismissedDatePropagation, setDismissedDatePropagation] = useState(false);
  const clientDetails = useRef<HTMLDetailsElement>(null);
  const taskSection = useRef<HTMLHeadingElement>(null);
  const budgetTrigger = useRef<HTMLButtonElement>(null);
  const id = group.items[0].preview.previewId;
  const projectDate = parseStoredDeadline(group.deadlineDate);
  const includedCount = group.items.filter(({ preview }) => !omitted.has(preview.previewId)).length;
  const deadlineLabel = projectDate ? formatCalendarDate(projectDate) : "Add date";
  const budgetLabel = group.amount ? formatProjectBudget({ project: { amount: group.amount }, tasks: [] }) : "Add budget";
  const dateQuestions = group.items.flatMap(({ preview, originalIndex }) => {
    const pending = evidence.taskDeadlines[preview.previewId];
    return pending?.choices && !omitted.has(preview.previewId) && !parseStoredDeadline(preview.deadline_date)
      ? [{ id: preview.previewId, title: preview.task || "this task", index: originalIndex, pending }]
      : [];
  });
  const needsDeadline = evidence.projectDeadline?.choices && !projectDate ? evidence.projectDeadline : undefined;
  const needsBudget = evidence.budget && !group.amount ? evidence.budget : undefined;
  const needsClient = clientMatch && !confirmedClient && !newClient;
  const confirmations = dateQuestions.length + Number(Boolean(needsDeadline)) + Number(Boolean(needsBudget)) + Number(Boolean(needsClient));
  const summary = group.projectSummary.match(/^.+?[.!?](?=\s|$)/u)?.[0] ?? group.projectSummary;
  const contactName = group.contactName === group.clientName ? "" : group.contactName;

  function confirmExistingClient() {
    if (!clientMatch) return;
    onProject({ clientName: clientMatch.name, newClient: false, confirmedClient: clientMatch.name,
      contactName: contactName || clientMatch.contactName || "" });
    focusAfterAnswer(fieldKey(id, "client"));
  }

  function assignProjectDate(date: DateOnly | null) {
    onProject({ deadlineDate: date ?? "", deadline: date ?? "" });
    if (date && !dismissedDatePropagation) setShowDatePropagation(true);
  }

  function closeBudget() {
    setEditingBudget(false);
    requestAnimationFrame(() => budgetTrigger.current?.focus());
  }

  function openClientDetails(field: "client" | "contact" = "client") {
    const details = clientDetails.current;
    if (!details) return;
    details.open = true;
    requestAnimationFrame(() => document.getElementById(fieldKey(id, field) + "-input")?.focus());
  }

  function focusTasks() {
    const first = group.items.find(({ preview }) => !omitted.has(preview.previewId)) ?? group.items[0];
    const control = document.getElementById(taskFieldKey(first.preview.previewId, "title"))?.querySelector("button");
    if (control) control.click();
    else taskSection.current?.focus();
  }

  function focusAfterAnswer(key: string) {
    requestAnimationFrame(() => focusMatchingField([key]));
  }

  return <div className="tt-round-b-stack">
    {confirmations > 0 && <Card className="tt-review-decisions">
      <h2 className="tt-heading">{confirmations} {confirmations === 1 ? "thing" : "things"} to confirm</h2>
      {needsDeadline?.choices && <DeadlineDecision name="Project deadline" contact={contactName}
        quotes={needsDeadline.quotes} choices={needsDeadline.choices}
        onPick={(date) => { assignProjectDate(date); focusAfterAnswer(fieldKey(id, "deadline")); }}
        onOther={() => setDateTarget({ name: "Project deadline", value: null })} />}
      {dateQuestions.map(({ id: taskId, title, index, pending }) => <DeadlineDecision key={taskId}
        name={title} quotes={pending.quotes} choices={pending.choices ?? []}
        onPick={(date) => { onTaskDate(index, date); focusAfterAnswer(taskFieldKey(taskId, "date")); }}
        onOther={() => setDateTarget({ name: "Due date for " + title, value: null, taskIndex: index })} />)}
      {needsBudget && <Decision title={needsBudget.question} quotes={needsBudget.quote ? [needsBudget.quote] : []}>
        {needsBudget.options.map((amount) => <Button key={amount} variant="secondary" size="sm"
          onClick={() => { onProject({ amount }); focusAfterAnswer(fieldKey(id, "budget")); }}>
          {formatProjectBudget({ project: { amount }, tasks: [] })}
        </Button>)}
        <Button variant="secondary" size="sm" onClick={() => {
          setEditingBudget(true);
          document.getElementById(fieldKey(id, "budget"))?.scrollIntoView?.({ block: "nearest" });
        }}>Other budget</Button>
      </Decision>}
      {needsClient && <Decision title={"Same client as " + clientMatch.name + "?"}>
        <Button variant="secondary" size="sm" onClick={confirmExistingClient}>Yes</Button>
        <Button variant="secondary" size="sm" onClick={() => {
          onProject({ clientName: "", contactName, newClient: true, confirmedClient: undefined });
          openClientDetails();
        }}>New client</Button>
      </Decision>}
    </Card>}

    <Card className="tt-round-b-stack tt-review-summary">
      <div className="tt-review-project-heading">
        <ClientAvatar name={group.clientName} clientId={confirmedClient ? clientMatch?.id : undefined} />
        <div>
          <InlineName label="Project name" value={group.projectTitle} fallback="Name this project"
            className="tt-review-project-name tt-heading" onSave={(projectTitle) => onProject({ projectTitle })} />
          <div className="tt-review-client-line">
            <div id={fieldKey(id, "client")} {...connect([fieldKey(id, "client")], "client")}>
              <Button size="sm" variant="text" onClick={() => openClientDetails()}>
                <bdi dir="auto">{needsClient ? "Confirm client" : group.clientName || "Add client name"}</bdi>
              </Button>
            </div>
            {confirmedClient && <span>Existing client</span>}
            {contactName && <div id={fieldKey(id, "contact")} {...connect([fieldKey(id, "contact")], "client")}>
              <Button size="sm" variant="text" onClick={() => openClientDetails("contact")}><bdi dir="auto">{contactName}</bdi></Button>
            </div>}
          </div>
        </div>
      </div>
      {summary && <p className="tt-review-summary-text" dir="auto">{summary}</p>}
      <div className="tt-review-metrics">
        <div id={fieldKey(id, "deadline")} {...connect([fieldKey(id, "deadline")], "date")}>
          <Button variant="secondary" className="tt-review-metric" aria-label={"Deadline " + deadlineLabel} aria-haspopup="dialog"
            onClick={() => setDateTarget({ name: "Project deadline", value: projectDate })}>
            <span>Deadline</span><strong>{deadlineLabel}</strong>
          </Button>
        </div>
        <div id={fieldKey(id, "budget")} {...connect([fieldKey(id, "budget")], "budget")}>
          <Button ref={budgetTrigger} variant="secondary" className="tt-review-metric" aria-label={"Budget " + budgetLabel} aria-expanded={editingBudget}
            onClick={() => setEditingBudget((current) => !current)}>
            <span>Budget</span><strong dir="auto">{budgetLabel}</strong>
          </Button>
        </div>
        <Button variant="secondary" className="tt-review-metric" aria-label={`Edit tasks · ${includedCount} selected`} onClick={focusTasks}>
          <span>Tasks</span><strong>{includedCount}</strong>
        </Button>
      </div>
      {editingBudget && <div {...connect([fieldKey(id, "budget")], "budget")}>
        <BudgetEditor value={group.amount} onCancel={closeBudget}
          onSave={(amount) => { onProject({ amount }); closeBudget(); }} />
      </div>}
      {showDatePropagation && projectDate && includedCount > 0 && <div className="tt-review-propagate">
        <span>Use {formatCalendarDate(projectDate)} for all selected tasks?</span>
        <div className="tt-round-b-actions">
          <Button variant="secondary" size="sm" onClick={() => {
            onApplyToTasks(projectDate);
            setShowDatePropagation(false);
            setDismissedDatePropagation(true);
          }}>Apply to all tasks</Button>
          <Button variant="text" size="sm" onClick={() => {
            setShowDatePropagation(false);
            setDismissedDatePropagation(true);
          }}>Keep individual dates</Button>
        </div>
      </div>}

      <Disclosure ref={clientDetails} label={
        <span className="tt-review-client-disclosure"
          {...connect([fieldKey(id, "email"), fieldKey(id, "phone")], "client")}>Edit client details and priority</span>
      }>
        <div className="tt-request-fields">
          <div className="tt-review-client-input" {...connect([fieldKey(id, "client")], "client")}>
            <Input label="Client" id={fieldKey(id, "client") + "-input"} value={group.clientName} onChange={(event) => onProject({
              clientName: event.target.value, confirmedClient: undefined,
            })} />
            {newClient && <p className="tt-review-subtle">
              {existingNameTaken ? "This name already belongs to a client. Enter a distinct name." : "Enter a distinct name for the new client."}
            </p>}
            {newClient && clientMatch && <Button variant="text" size="sm" onClick={confirmExistingClient}>Use existing client</Button>}
          </div>
          <Select label="Priority" value={group.priority} onChange={(event) => {
            const { value } = event.target;
            if (value === "Low" || value === "Medium" || value === "High") onPriority(value);
          }}>
            {!group.priority && <option value="">Not specified</option>}
            <option>Low</option><option>Medium</option><option>High</option>
          </Select>
          <div {...connect([fieldKey(id, "contact")], "client")}>
            <Input label="Contact" id={fieldKey(id, "contact") + "-input"} value={group.contactName}
              onChange={(event) => onProject({ contactName: event.target.value })} />
          </div>
          <div id={fieldKey(id, "email")} {...connect([fieldKey(id, "email")], "client")}>
            <Input label="Email" type="email" value={group.client_email} onChange={(event) => onProject({ client_email: event.target.value })} />
          </div>
          <div id={fieldKey(id, "phone")} {...connect([fieldKey(id, "phone")], "client")}>
            <Input label="Phone" type="tel" value={group.client_phone} onChange={(event) => onProject({ client_phone: event.target.value })} />
          </div>
          <Textarea label="Notes" rows={2} value={group.client_notes} onChange={(event) => onProject({ client_notes: event.target.value })} />
        </div>
      </Disclosure>
    </Card>

    <Card className="tt-review-tasks">
      <h2 className="tt-heading tt-focus" ref={taskSection} tabIndex={-1}>Tasks</h2>
      <ul>
        {group.items.map(({ preview, originalIndex }) => {
          const selected = !omitted.has(preview.previewId);
          const date = parseStoredDeadline(preview.deadline_date);
          const taskTitle = preview.task || "Untitled task";
          const titleKey = taskFieldKey(preview.previewId, "title");
          const dateKey = taskFieldKey(preview.previewId, "date");
          return <li className="tt-review-task" key={preview.previewId} data-omitted={!selected}>
            <input className="tt-focus" aria-label={taskTitle} type="checkbox" checked={selected}
              onChange={() => onToggleTask(preview.previewId)} />
            <div id={titleKey} {...connect([titleKey], "task")}>
              <InlineName label="Task name" value={preview.task} fallback="Untitled task"
                className="tt-review-task-title" onSave={(title) => onTaskTitle(originalIndex, title)} />
            </div>
            <div id={dateKey} {...connect([dateKey], "date")}>
              <Button size="sm" variant="secondary" className="tt-review-date-chip" aria-haspopup="dialog"
                aria-label={(date ? formatCalendarDate(date) : "Add date") + " for " + taskTitle}
                onClick={() => setDateTarget({ taskIndex: originalIndex, name: "Due date for " + taskTitle, value: date })}>
                {date ? formatCalendarDate(date) : "Add date"}
              </Button>
            </div>
          </li>;
        })}
      </ul>
    </Card>

    <DesignDateDialog open={Boolean(dateTarget)} label={dateTarget?.name ?? "Choose due date"} value={dateTarget?.value ?? null}
      onClose={() => setDateTarget(null)} onChange={(date) => {
        if (!dateTarget) return;
        if (dateTarget.taskIndex === undefined) assignProjectDate(date);
        else onTaskDate(dateTarget.taskIndex, date ?? "");
        setDateTarget(null);
      }} />
  </div>;
}
