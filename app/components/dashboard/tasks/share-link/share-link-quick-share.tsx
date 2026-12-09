"use client";

import { useState, type CSSProperties } from "react";

import { Button, Card, Checkbox, Input, ProgressBar, Textarea } from "@/app/components/ui/primitives";
import { formatProjectBudget } from "../../projects/projects-model";
import { formatCalendarDate, parseStoredDeadline } from "@/lib/tasks/date-only";
import { deriveClientProjectStatus, deriveClientShareTaskWorkflowStatus } from "@/lib/share/client-share-task-state";
import { resolveClientShareDirection } from "@/lib/share/client-share-direction";
import { fieldLabel, inputBase, row, stack } from "../../ui/styles";
import { dashboardColors, dashboardTypography } from "../../ui/tokens";
import {
  setSharePinRequestSchema,
  type MappedShareLinkResource,
  type MappedShareLinkTask,
  type ShareLinkManagementStateData,
} from "@/lib/share/share-contracts";
import type { TaskProjectGroup } from "../task-types";
import type { TaskResource } from "../../resources/resource-api";
import {
  buildQuickShareTaskProgress,
  isEligibleSubtask,
  percentComplete,
  quickShareAttachmentCandidates,
} from "./quick-share-defaults";
import { ClientShareStatus, ClientShareTaskRow, ClientShareUpdatedDate } from "./client-project-view";

/*
  Objective B -- the owner's entire normal "Share with client" panel
  content. Replaces the old draft/save-configuration/activate flow as the
  owner's normal entry point. This component is presentation + local
  draft state only; every actual write happens through useShareLink's
  shareUpdate action (one orchestrated call), never through calls made
  directly from here.

  Draft visibility settings apply to the live preview immediately.
  Publishing sends them through the same transaction as selected content.
*/

type ManagedShareLink = NonNullable<ShareLinkManagementStateData["link"]>;

export type SharePresentation = {
  tasksVisible: boolean;
  targetDateVisible: boolean;
  statusVisible: boolean;
  filesVisible: boolean;
  updatesVisible: boolean;
  budgetVisible: boolean;
  ownerDisplayName: string | null;
};

const visibilityOptions = [
  ["tasksVisible", "Tasks"],
  ["targetDateVisible", "Deadlines"],
  ["statusVisible", "Status"],
  ["filesVisible", "Files & links"],
  ["updatesVisible", "Published updates"],
  ["budgetVisible", "Budget"],
] as const;

export function sharePresentation(link: ManagedShareLink | null, ownerDisplayNameSuggestion?: string): SharePresentation {
  return {
    tasksVisible: link?.tasksVisible ?? true,
    targetDateVisible: link?.targetDateVisible ?? false,
    statusVisible: link?.statusVisible ?? true,
    filesVisible: link?.filesVisible ?? true,
    updatesVisible: link?.updatesVisible ?? true,
    budgetVisible: link?.budgetVisible ?? false,
    ownerDisplayName: link?.ownerDisplayName ?? ownerDisplayNameSuggestion ?? null,
  };
}

export type ShareUpdateSubmission = {
  updateBody: string;
  // A freshly-typed PIN to SET (never used to clear an existing one), or
  // null when no new PIN is being set this submission.
  pin: string | null;
  // True only when the owner unchecked "Protect with a PIN" for a link
  // that already had one -- tells shareUpdate to call the existing
  // clear-PIN path. Mutually exclusive with `pin` by construction (see
  // handleShare below): a submission is never both setting and clearing.
  clearPin: boolean;
  attachmentResourceIds: string[];
  // Phase 5A -- the checkbox's current value, always sent (never
  // conditionally omitted): save_share_configuration's own
  // IS DISTINCT FROM comparison already no-ops (no configuration_version
  // bump, no row write) when this matches the link's current persisted
  // value, so always including it here needs no "did it actually
  // change" logic on this side. Reuses the existing commentsEnabled
  // column/RPC field -- not a second comments flag.
  commentsEnabled: boolean;
  presentation?: SharePresentation;
};

export type ShareLinkQuickShareProps = {
  link: ManagedShareLink | null;
  ownerDisplayNameSuggestion?: string;
  mappedTasks: MappedShareLinkTask[];
  mappedResources: MappedShareLinkResource[];
  publishedUpdateAt?: string;
  project: TaskProjectGroup;
  resources: TaskResource[];
  resourcesLoading: boolean;
  pending: boolean;
  disabled: boolean;
  onShare: (submission: ShareUpdateSubmission) => void;
};

export function ShareLinkQuickShare({
  link,
  ownerDisplayNameSuggestion,
  mappedTasks,
  mappedResources,
  publishedUpdateAt,
  project,
  resources,
  resourcesLoading,
  pending,
  disabled,
  onShare,
}: ShareLinkQuickShareProps) {
  // Whether the link, as last read from the server, already has a PIN --
  // the checkbox's own starting position, and the dividing line between
  // "enabling a brand-new PIN" (input required) and "already protected,
  // untouched or being disabled" (no input, nothing to type -- the
  // existing PIN value is never fetched or shown, see the file header).
  const initialHasPin = link?.hasPin ?? false;
  // Phase 5A -- a brand-new link (no link yet) has no persisted
  // commentsEnabled value to reflect; false matches the column's own
  // default (comments_enabled boolean not null default false) and the
  // existing isFirstShare settings default in useShareLink's own
  // shareUpdate action.
  const initialCommentsEnabled = link?.commentsEnabled ?? false;

  const [updateBody, setUpdateBody] = useState("");
  const [pinEnabled, setPinEnabled] = useState(initialHasPin);
  const [pinValue, setPinValue] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<Set<string>>(
    () => new Set(mappedResources.map((resource) => resource.resourceId))
  );
  const [commentsEnabled, setCommentsEnabled] = useState(initialCommentsEnabled);
  const [presentation, setPresentation] = useState(() => sharePresentation(link, ownerDisplayNameSuggestion));

  // A fresh authoritative read (open, or the refresh after a successful
  // share) resets every local draft field -- an owner's typed update
  // must never linger past the share it was written for. The PIN
  // checkbox specifically resets to the link's own current hasPin, not
  // unconditionally to false -- an already-protected link must always
  // reopen with the checkbox checked. The "Allow client messages"
  // checkbox follows the exact same rule for commentsEnabled: toggling
  // it alone (without clicking Share update) never persists, so a
  // reopen/refresh must always reflect the link's own last-PERSISTED
  // value, never a discarded local draft.
  const draftKey = JSON.stringify([link?.id, link?.configurationVersion, initialHasPin, initialCommentsEnabled, ownerDisplayNameSuggestion]);
  const [previousDraftKey, setPreviousDraftKey] = useState(draftKey);
  if (previousDraftKey !== draftKey) {
    setPreviousDraftKey(draftKey);
    setPinEnabled(initialHasPin);
    setPinValue("");
    setPinError(null);
    setSelectedAttachmentIds(new Set(mappedResources.map((resource) => resource.resourceId)));
    setCommentsEnabled(initialCommentsEnabled);
    setPresentation(sharePresentation(link, ownerDisplayNameSuggestion));
  }

  const progress = buildQuickShareTaskProgress(project.subtasks, mappedTasks);
  const hasSharedTaskProgress = presentation.tasksVisible &&
    (progress.completed + progress.inProgress + progress.waitingForFeedback > 0);
  const previewStatus = deriveClientProjectStatus(project.status, hasSharedTaskProgress);
  const percent = percentComplete(progress);
  const previewDeadline = parseStoredDeadline(project.deadline_date);
  const attachmentCandidates = quickShareAttachmentCandidates(resources);
  const mappedTaskById = new Map(mappedTasks.map((task) => [task.subtaskId, task]));
  const previewTasks = presentation.tasksVisible ? project.subtasks.filter((task) =>
    isEligibleSubtask(task) && (!mappedTaskById.size || mappedTaskById.has(String(task.id)))) : [];
  const orderedPreviewTasks = mappedTasks.length ? [...previewTasks].sort((a, b) =>
    (mappedTaskById.get(String(a.id))?.displayOrder ?? 0) - (mappedTaskById.get(String(b.id))?.displayOrder ?? 0) ||
    Number(a.id) - Number(b.id)) : previewTasks;
  const previewTitle = link?.titleVisible === false ? null : project.projectTitle;
  const previewDirection = resolveClientShareDirection(link?.contentDirection ?? "auto", previewTitle, orderedPreviewTasks);
  const isRtlPreview = previewDirection === "rtl";

  function toggleAttachment(id: string) {
    setSelectedAttachmentIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handlePinCheckboxChange(checked: boolean) {
    setPinEnabled(checked);
    if (!checked) {
      setPinValue("");
      setPinError(null);
    }
  }

  // The checkbox is the single enable/disable control: checking it on a
  // link with no PIN yet requires typing one now (a brand-new PIN is
  // being set); leaving it checked on an already-protected link needs no
  // input at all (nothing changed, the existing PIN is left exactly as
  // persisted -- its value is never fetched or shown); unchecking it on
  // an already-protected link means "disable PIN" (clearPin), never
  // "set a blank PIN".
  function handleShare() {
    let pin: string | null = null;
    let clearPin = false;

    if (pinEnabled && !initialHasPin) {
      const parsed = setSharePinRequestSchema.safeParse({ pin: pinValue });
      if (!parsed.success) {
        setPinError("PIN must be exactly 4-6 digits.");
        return;
      }
      pin = parsed.data.pin;
    } else if (!pinEnabled && initialHasPin) {
      clearPin = true;
    }

    setPinError(null);
    onShare({
      updateBody: presentation.updatesVisible ? updateBody : "",
      pin,
      clearPin,
      attachmentResourceIds: Array.from(selectedAttachmentIds),
      commentsEnabled,
      presentation: { ...presentation, ownerDisplayName: presentation.ownerDisplayName?.trim() || null },
    });
  }

  return (
    <div className="tt-share-composer">
      <div style={stack(4)}>
      <fieldset className="tt-share-visibility" disabled={disabled}>
        <legend>What the client sees</legend>
        {visibilityOptions.map(([key, label]) => (
          <label key={key}>
            <Checkbox checked={presentation[key]}
              onChange={(event) => setPresentation({ ...presentation, [key]: event.target.checked })} />
            {label}
          </label>
        ))}
      </fieldset>
      <Input label="Your name or business name on the link" value={presentation.ownerDisplayName ?? ""}
        maxLength={120} disabled={disabled}
        onChange={(event) => setPresentation({ ...presentation, ownerDisplayName: event.target.value })} />
      {presentation.updatesVisible && <Textarea
        label="Client update"
        value={updateBody}
        disabled={disabled}
        maxLength={5000}
        rows={3}
        placeholder="Optional message to your client"
        onChange={(event) => setUpdateBody(event.target.value)}
      />}
      {presentation.filesVisible && <div style={stack(2)}>
        <span style={fieldLabel}>Attachments</span>
        {attachmentsOpen ? (
          <div style={stack(2)}>
            {resourcesLoading ? (
              <p style={mutedTextStyle}>Loading...</p>
            ) : attachmentCandidates.length === 0 ? (
              <p style={mutedTextStyle}>No files or links available to attach yet.</p>
            ) : (
              attachmentCandidates.map((resource) => (
                <label key={resource.id} style={{ ...row(2), cursor: disabled ? "not-allowed" : "pointer" }}>
                  <Checkbox
                    checked={selectedAttachmentIds.has(resource.id)}
                    disabled={disabled}
                    onChange={() => toggleAttachment(resource.id)}
                  />
                  <span style={attachmentLabelStyle}>
                    {resource.title?.trim() || "Untitled attachment"}
                  </span>
                </label>
              ))
            )}
          </div>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAttachmentsOpen(true)}
            disabled={disabled}
          >
            {selectedAttachmentIds.size > 0
              ? `${selectedAttachmentIds.size} attachment${selectedAttachmentIds.size === 1 ? "" : "s"} selected`
              : "Add attachment"}
          </Button>
        )}
      </div>}

      <div style={stack(2)}>
        <span style={fieldLabel}>Security</span>
        <div style={stack(2)}>
          <label style={{ ...row(2), cursor: disabled ? "not-allowed" : "pointer" }}>
            <Checkbox
              checked={commentsEnabled}
              disabled={disabled}
              onChange={(event) => setCommentsEnabled(event.target.checked)}
            />
            <span style={toggleLabelStyle}>Allow client messages</span>
          </label>
          <label style={{ ...row(2), cursor: disabled ? "not-allowed" : "pointer" }}>
            <Checkbox
              checked={pinEnabled}
              disabled={disabled}
              onChange={(event) => handlePinCheckboxChange(event.target.checked)}
            />
            <span style={toggleLabelStyle}>Protect with a PIN (optional)</span>
          </label>
          {pinEnabled && !initialHasPin ? (
            <div style={stack(1)}>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pinValue}
                disabled={disabled}
                placeholder="4-6 digit PIN"
                onChange={(event) => {
                  setPinValue(event.target.value);
                  setPinError(null);
                }}
                style={inputBase}
                aria-label="PIN"
              />
              {pinError ? <p style={errorTextStyle}>{pinError}</p> : null}
            </div>
          ) : null}
        </div>
      </div>

      <Button onClick={handleShare} loading={pending} disabled={disabled}>
        Share update
      </Button>
      </div>
      <Card className="tt-share-live" aria-label="Live client preview" dir={previewDirection}>
        <h3 className="tt-heading">Client preview</h3>
        {presentation.ownerDisplayName?.trim() && <p><bdi dir="auto">{presentation.ownerDisplayName.trim()}</bdi></p>}
        <strong><bdi dir="auto">{previewTitle ?? "Project progress"}</bdi></strong>
        {isRtlPreview && <ClientShareUpdatedDate
          lastUpdatedAt={(presentation.updatesVisible ? publishedUpdateAt : undefined) ?? link?.activatedAt} />}
        {presentation.statusVisible && previewStatus && (isRtlPreview
          ? <div><ClientShareStatus status={previewStatus} /></div>
          : <p>{previewStatus === "completed" ? "Completed" : previewStatus === "in_progress" ? "In progress" : "Not started"}</p>)}
        {presentation.targetDateVisible && previewDeadline && <p>Deadline {formatCalendarDate(previewDeadline)}</p>}
        {presentation.budgetVisible && <p>Budget {formatProjectBudget({ project: project.project, tasks: [] })}</p>}
        {presentation.tasksVisible && (progress.total > 0 ? (
          <div aria-label="Project progress">
            <p style={percentTextStyle}><bdi dir="ltr">{percent}% complete</bdi></p>
            <ProgressBar value={progress.completed} max={progress.total} label="Project tasks completed" showValue={false} />
            <p style={summaryTextStyle}><bdi dir="ltr">{formatProgressSummary(progress)}</bdi></p>
            <ul className="tt-share-preview-task-list">
              {isRtlPreview ? orderedPreviewTasks.map((task) => (
                <ClientShareTaskRow key={task.id} title={task.title}
                  workflowStatus={deriveClientShareTaskWorkflowStatus({ status: task.status, completedAt: task.completed_at })}
                  dueDate={presentation.targetDateVisible ? task.deadline_date ?? undefined : undefined}
                  waitingForClientFeedback={mappedTaskById.get(String(task.id))?.waitingForClientFeedback ?? false} />
              )) : previewTasks.map((task) => <li key={task.id}><bdi dir="auto">{task.title}</bdi></li>)}
            </ul>
          </div>
        ) : <p><bdi dir="ltr">This project has no tasks yet.</bdi></p>)}
        {presentation.updatesVisible && updateBody.trim() && <p className="tt-share-update-body"><bdi dir="auto">{updateBody.trim()}</bdi></p>}
        {presentation.filesVisible && selectedAttachmentIds.size > 0 && <ul>
          {attachmentCandidates.filter(({ id }) => selectedAttachmentIds.has(id)).map((resource) =>
            <li key={resource.id}><bdi dir="auto">{resource.title || "Untitled attachment"}</bdi></li>)}
        </ul>}
      </Card>
    </div>
  );
}

function formatProgressSummary(progress: {
  completed: number;
  inProgress: number;
  comingUp: number;
  waitingForFeedback: number;
  unknown: number;
}): string {
  const parts = [
    `${progress.completed} completed`,
    `${progress.inProgress} in progress`,
    `${progress.comingUp} coming up`,
  ];
  if (progress.waitingForFeedback > 0) {
    parts.push(`${progress.waitingForFeedback} waiting for your feedback`);
  }
  if (progress.unknown > 0) {
    parts.push(`${progress.unknown} status unavailable`);
  }
  return parts.join(" · ");
}

const percentTextStyle: CSSProperties = {
  fontSize: dashboardTypography.size.xl,
  fontWeight: dashboardTypography.weight.bold,
  color: dashboardColors.text.primary,
};

const summaryTextStyle: CSSProperties = {
  fontSize: dashboardTypography.size.sm,
  color: dashboardColors.text.secondary,
};

const mutedTextStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size.sm,
  color: dashboardColors.text.muted,
};

const toggleLabelStyle: CSSProperties = {
  fontSize: dashboardTypography.size.md,
  color: dashboardColors.text.secondary,
};

const attachmentLabelStyle: CSSProperties = {
  fontSize: dashboardTypography.size.md,
  color: dashboardColors.text.primary,
};

const errorTextStyle: CSSProperties = {
  margin: 0,
  fontSize: dashboardTypography.size.sm,
  color: dashboardColors.status.red,
};
