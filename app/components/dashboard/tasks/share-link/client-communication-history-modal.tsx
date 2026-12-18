"use client";

import { useEffect, useState, type CSSProperties, type FormEvent } from "react";

import { Button, Textarea, EmptyState } from "@/app/components/ui/primitives";
import type { OwnerShareMessage, OwnerShareMessageStatus } from "@/lib/share/share-contracts";
import { useOwnerShareMessages } from "./use-owner-share-messages";

/*
  Phase 5D -- the owner's Client Communication History surface. Mirrors
  the UX shape of project-update-history-modal.tsx (header + toolbar +
  chronological list, loading/empty/error states) but shares NONE of its
  data, types, or styles -- this reads only share_messages via
  useOwnerShareMessages/GET /api/share-links/[id]/messages, never
  project_timeline_events or Project Update history. Deliberately not a
  standalone Dialog: it is rendered as swapped-in CONTENT
  inside ShareLinkPanel's own already-open Dialog (see that
  file's `view === "messages"` branch), the exact same pattern
  ShareLinkPanel already uses for its "Client preview" view -- this
  avoids ever having two independent top-level dialogs (each with its
  own Escape/focus-trap handling) open at once.

  Opening this view never mutates anything -- only the explicit "Mark
  reviewed"/"Resolve"/"Dismiss"/"Send reply" actions below do.
*/

const STATUS_LABELS: Record<OwnerShareMessageStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  resolved: "Resolved",
  dismissed: "Dismissed",
  // 'converted' is read-only, Phase 6-exclusive vocabulary -- never
  // reachable through any action in this component, but the type this
  // label map covers includes it since a read CAN observe it once
  // Phase 6 exists. No action ever sets it.
  converted: "Converted",
};

export type ClientCommunicationHistoryModalProps = {
  shareLinkId: string;
  initialMessageId?: string;
  onClose: () => void;
  /** PHASE 5F -- true when `shareLinkId` is a historical (no longer
   * active/manageable) link resolved as a fallback, not the project's
   * current share link. Shows a subtle note so the owner cannot infer
   * the underlying link still works -- see share-link-panel.tsx's own
   * `isHistoricalMessagesLink` for how this is determined. */
  isHistorical?: boolean;
  /** PHASE 5F -- false suppresses the Reply affordance entirely.
   * `send_share_message_reply` has no link-state check of its own (only
   * ownership), so a reply on a revoked link would be silently accepted
   * by the RPC yet could never reach the client (public access is
   * already denied for a revoked link) -- an owner action that LOOKS
   * successful but is actually meaningless. Defaults to `true`
   * (unchanged behavior) for every caller that does not pass it. */
  canReply?: boolean;
  /** PHASE 6B -- explicit, owner-initiated "Analyze as client update"
   * action for one eligible client-authored message. Unlike `canReply`,
   * this is NOT gated by link state: conversion eligibility depends only
   * on the message/project relationship (loadShareMessageForConversion),
   * never on whether the originating link is still active -- a revoked
   * link's retained history remains fully convertible. The actual
   * analyze-or-resume call and the hand-off into the existing Client
   * Update review experience both live in this prop's implementation,
   * one level up (share-link-panel.tsx's own caller) -- this component
   * only tracks its own per-message busy/error state around the call. */
  onAnalyzeMessage: (messageId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
};

export function ClientCommunicationHistoryModal({
  shareLinkId,
  initialMessageId,
  onClose,
  isHistorical = false,
  canReply = true,
  onAnalyzeMessage,
}: ClientCommunicationHistoryModalProps) {
  const { state, mutation, refetch, reply, updateStatus } = useOwnerShareMessages(
    shareLinkId,
    true
  );
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [analyzingMessageId, setAnalyzingMessageId] = useState<string | null>(null);
  const [analyzeErrorByMessageId, setAnalyzeErrorByMessageId] = useState<Record<string, string>>({});

  const busy = mutation.status === "pending";
  const messages = state.status === "loaded" ? state.messages : [];
  const unreadCount = state.status === "loaded" ? state.unreadCount : null;
  useEffect(() => {
    if (!initialMessageId || state.status !== "loaded") return;
    document.getElementById("client-message-" + initialMessageId)?.scrollIntoView?.({ block: "nearest" });
  }, [initialMessageId, state]);

  async function handleAnalyzeMessage(messageId: string) {
    if (busy || analyzingMessageId) return;

    setAnalyzingMessageId(messageId);
    setAnalyzeErrorByMessageId((prev) => {
      const next = { ...prev };
      delete next[messageId];
      return next;
    });

    const result = await onAnalyzeMessage(messageId);

    setAnalyzingMessageId(null);
    if (!result.ok) {
      setAnalyzeErrorByMessageId((prev) => ({ ...prev, [messageId]: result.error }));
    }
  }

  function startReply(messageId: string) {
    if (busy || !canReply) return;
    setReplyingToId(messageId);
    setReplyBody("");
    setReplyError(null);
  }

  function cancelReply() {
    if (busy) return;
    setReplyingToId(null);
    setReplyBody("");
    setReplyError(null);
  }

  async function handleReplySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !replyingToId || !canReply) return;

    if (replyBody.trim().length === 0) {
      setReplyError("Enter a reply.");
      return;
    }

    setReplyError(null);
    const ok = await reply(replyingToId, replyBody);
    if (ok) {
      setReplyingToId(null);
      setReplyBody("");
    }
  }

  async function handleStatusChange(messageId: string, status: OwnerShareMessageStatus) {
    if (busy) return;
    if (status === "converted") return;
    await updateStatus(messageId, status);
  }

  return (
    <div style={containerStyle}>
      <header style={headerStyle}>
        <div style={headerTextStyle}>
          <h3 className="tt-heading" style={titleStyle}>Client messages</h3>
          <p style={subtitleStyle}>Chronological conversation between you and your client.</p>
        </div>
        <Button variant="text" size="sm" onClick={onClose}>
          Back
        </Button>
      </header>

      {isHistorical ? (
        <p style={historicalNoticeStyle}>
          This share link has been revoked. Clients can no longer send or receive messages
          here, but the history below is preserved.
        </p>
      ) : null}

      <div style={toolbarStyle}>
        <span style={countTextStyle} role="status" aria-live="polite">
          {unreadCount !== null && state.status !== "loading" ? `${unreadCount} unread` : ""}
        </span>
        <Button
          type="button"
          onClick={() => void refetch()}
          disabled={state.status === "loading"}
          variant="secondary"
        >
          Refresh
        </Button>
      </div>

      {state.status === "loading" || state.status === "idle" ? (
        <StatePanel text="Loading client messages..." liveRole="status" />
      ) : state.status === "error" ? (
        <StatePanel text={state.error} liveRole="alert" />
      ) : messages.length === 0 ? (
        <EmptyState title="No client messages yet." />
      ) : (
        <ul style={listStyle} aria-label="Client message history">
          {messages.map((message) => (
            <li key={message.id} id={"client-message-" + message.id} style={itemStyle}>
              <MessageCard
                message={message}
                busy={busy}
                canReply={canReply}
                isReplying={replyingToId === message.id}
                replyBody={replyBody}
                replyError={replyError}
                onStartReply={() => startReply(message.id)}
                onCancelReply={cancelReply}
                onReplyBodyChange={setReplyBody}
                onSubmitReply={handleReplySubmit}
                onStatusChange={(status) => handleStatusChange(message.id, status)}
                isAnalyzing={analyzingMessageId === message.id}
                analyzeError={analyzeErrorByMessageId[message.id] ?? null}
                onAnalyzeMessage={() => void handleAnalyzeMessage(message.id)}
              />
            </li>
          ))}
        </ul>
      )}

      {mutation.status === "error" ? (
        <p role="alert" style={mutationErrorStyle}>
          {mutation.error}
        </p>
      ) : null}
    </div>
  );
}

function MessageCard({
  message,
  busy,
  canReply,
  isReplying,
  replyBody,
  replyError,
  onStartReply,
  onCancelReply,
  onReplyBodyChange,
  onSubmitReply,
  onStatusChange,
  isAnalyzing,
  analyzeError,
  onAnalyzeMessage,
}: {
  message: OwnerShareMessage;
  busy: boolean;
  canReply: boolean;
  isReplying: boolean;
  replyBody: string;
  replyError: string | null;
  onStartReply: () => void;
  onCancelReply: () => void;
  onReplyBodyChange: (value: string) => void;
  onSubmitReply: (event: FormEvent<HTMLFormElement>) => void;
  onStatusChange: (status: OwnerShareMessageStatus) => void;
  isAnalyzing: boolean;
  analyzeError: string | null;
  onAnalyzeMessage: () => void;
}) {
  const isClient = message.authorType === "client";
  // Phase 7C -- anti-impersonation: authorType is server-controlled and
  // authoritative, but authorDisplayName is free client input with no
  // identity verification behind it -- a client could type "Owner",
  // "Support", the real owner's name, etc. The trusted role ("Client")
  // is always rendered as a fixed prefix the client can never remove or
  // spoof, with any client-supplied name appended only as a secondary,
  // visually subordinate label -- never as the identity itself. Owner
  // messages remain "You", unaffected (author_type='owner' has no
  // client-controlled display name at all).
  const clientDisplayName = isClient ? message.authorDisplayName?.trim() || null : null;
  const authorLabel = isClient ? "Client" : "You";
  // PHASE 6B -- owner-authored replies are never convertible (locked
  // product decision, already independently enforced at the database
  // layer by enforce_share_message_conversion_integrity); an
  // already-converted message is also never re-offered the action.
  // Reviewed/resolved/dismissed client messages remain eligible, and
  // link state (active/disabled/expired/revoked) does not affect
  // eligibility for retained history -- see this component's own
  // onAnalyzeMessage prop doc comment.
  const canAnalyzeAsClientUpdate = isClient && message.status !== "converted";
  // PHASE 6C -- once a message is converted, its owner review lifecycle
  // (Mark reviewed/Resolve/Dismiss) is terminal: set_share_message_status
  // itself now rejects every one of these with SHARE_MESSAGE_STATUS_TERMINAL,
  // so hiding them here is UX convenience, not the enforcement point.
  // Locked product decision (Phase 6 Accepted Plan / Phase 6C plan section
  // 11): Reply is deliberately NOT gated on converted -- "converted" is
  // terminal for the processing/status lifecycle only, not a statement
  // that communication with the client must stop.
  const isConverted = message.status === "converted";
  const canChangeLifecycleStatus = isClient && !isConverted;

  return (
    <article style={{ ...cardStyle, ...(isClient ? clientCardAccentStyle : ownerCardAccentStyle) }}>
      <div style={cardMetaStyle}>
        <span style={cardAuthorStyle}>
          {authorLabel}
          {clientDisplayName ? (
            <span dir="auto" style={cardAuthorNameStyle}>
              {" · "}
              {clientDisplayName}
            </span>
          ) : null}
        </span>
        <time style={cardTimeStyle} dateTime={message.createdAt}>
          {formatDateTime(message.createdAt)}
        </time>
      </div>

      <p dir="auto" style={cardBodyStyle}>
        {message.body}
      </p>

      {isClient ? (
        <div style={cardFooterStyle}>
          <span style={statusBadgeStyle}>{STATUS_LABELS[message.status]}</span>
          <div style={actionsRowStyle}>
            {canChangeLifecycleStatus ? (
              <>
                <Button
                  type="button"
                  onClick={() => onStatusChange("reviewed")}
                  disabled={busy}
                  variant="secondary" style={actionButtonStyle}
                >
                  Mark reviewed
                </Button>
                <Button
                  type="button"
                  onClick={() => onStatusChange("resolved")}
                  disabled={busy}
                  variant="secondary" style={actionButtonStyle}
                >
                  Resolve
                </Button>
                <Button
                  type="button"
                  onClick={() => onStatusChange("dismissed")}
                  disabled={busy}
                  variant="secondary" style={actionButtonStyle}
                >
                  Dismiss
                </Button>
              </>
            ) : null}
            {!isReplying && canReply ? (
              <Button type="button" onClick={onStartReply} disabled={busy} variant="text" style={actionButtonStyle}>
                Reply
              </Button>
            ) : null}
            {canAnalyzeAsClientUpdate ? (
              <Button
                type="button"
                className="tt-share-analyze" onClick={onAnalyzeMessage}
                disabled={busy || isAnalyzing}
                variant="secondary" style={actionButtonStyle}
              >
                {isAnalyzing ? "Analyzing…" : "Analyze as client update"}
              </Button>
            ) : null}
          </div>
          {analyzeError ? (
            <p role="alert" style={replyErrorStyle}>
              {analyzeError}
            </p>
          ) : null}
        </div>
      ) : null}

      {isClient && isReplying && canReply ? (
        <form onSubmit={onSubmitReply} style={replyFormStyle}>
          <Textarea label="Reply"
            id={`reply-${message.id}`}
            dir="auto"
            value={replyBody}
            onChange={(event) => onReplyBodyChange(event.target.value)}
            disabled={busy}
            rows={3}
            aria-invalid={Boolean(replyError)}
          />
          {replyError ? (
            <p role="alert" style={replyErrorStyle}>
              {replyError}
            </p>
          ) : null}
          <div style={replyActionsStyle}>
            <Button type="submit" disabled={busy} loading={busy}>
              {busy ? "Sending…" : "Send message"}
            </Button>
            <Button type="button" onClick={onCancelReply} disabled={busy} variant="text">
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}

function StatePanel({
  text,
  liveRole,
}: {
  text: string;
  liveRole?: "status" | "alert";
}) {
  return (
    <div
      style={statePanelStyle}
      role={liveRole}
      aria-live={liveRole ? (liveRole === "alert" ? "assertive" : "polite") : undefined}
    >
      <p style={liveRole === "alert" ? replyErrorStyle : statePanelTextStyle}>{text}</p>
    </div>
  );
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

const containerStyle: CSSProperties = {
  display: "grid",
  gap: 16,
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
};

const headerTextStyle: CSSProperties = {
  display: "grid",
  gap: 4,
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: 16,
  fontWeight: 600,
  color: "var(--tt-ink)",
};

const subtitleStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-text-3)",
};

const historicalNoticeStyle: CSSProperties = {
  margin: 0,
  padding: `8px 12px`,
  borderRadius: "var(--tt-radius-button)",
  background: "var(--tt-warning-soft)",
  color: "var(--tt-warning-on-soft)",
  fontSize: 13,
};

const toolbarStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};

const countTextStyle: CSSProperties = {
  fontSize: 13,
  color: "var(--tt-text-2)",
  fontWeight: 500,
};

const statePanelStyle: CSSProperties = {
  padding: 20,
  textAlign: "center",
};

const statePanelTextStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  color: "var(--tt-text-3)",
};

const listStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: 12,
  paddingInline: 4,
};

const itemStyle: CSSProperties = {
  minWidth: 0,
};

const cardStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  padding: 12,
  borderRadius: "var(--tt-radius-card)",
  background: "var(--tt-divider)",
  borderInlineStart: "3px solid transparent",
  minWidth: 0,
};

const clientCardAccentStyle: CSSProperties = {
  background: "var(--tt-ai-soft)",
  borderInlineStartColor: "var(--tt-ai)",
};

const ownerCardAccentStyle: CSSProperties = {
  borderInlineStartColor: "var(--tt-divider)",
};

const cardMetaStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
};

const cardAuthorStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--tt-ink)",
};

// Phase 7C -- visually subordinate to the trusted "Client"/"You" role
// label it always follows: lighter weight, muted color, never bold or
// primary-colored, so a client-supplied name can never be styled to
// look like the trusted role text itself.
const cardAuthorNameStyle: CSSProperties = {
  fontWeight: 400,
  color: "var(--tt-text-3)",
};

const cardTimeStyle: CSSProperties = {
  fontSize: 12,
  color: "var(--tt-text-3)",
  whiteSpace: "nowrap",
};

const cardBodyStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  color: "var(--tt-text-2)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const cardFooterStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
};

const statusBadgeStyle: CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: "var(--tt-text-3)",
};

const actionsRowStyle: CSSProperties = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
};

const actionButtonStyle: CSSProperties = { minHeight: 36 };

const replyFormStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  paddingTop: 8,
  borderTop: `1px solid var(--tt-divider)`,
};

const replyErrorStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-danger-on-soft)",
};

const replyActionsStyle: CSSProperties = {
  display: "flex",
  gap: 8,
};

const mutationErrorStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-danger-on-soft)",
};
