"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { Button, Input, Textarea } from "@/app/components/ui/primitives";

import { clientShareSectionLabelStyle, clientShareSectionStyle } from "./client-project-view";
import {
  usePublicShareMessages,
  type PublicShareMessage,
} from "./use-public-share-messages";

/*
  Phase 5D -- the public Client Communication History + send form,
  provided by the public page as a child of the client project view.
  The owner's authenticated Preview has no public-message fetch. Rendered ONLY when
  `commentsEnabled` is true; renders nothing at all otherwise, and the
  underlying hook performs no fetch in that case either.

  Public message projection fields are exactly
  {authorType, authorDisplayName, body, createdAt} -- no id of any kind
  exists to render, thread through a key, or place in a data attribute.
*/

const BODY_MAX_CODEPOINTS = 4000;
const NAME_MAX_CODEPOINTS = 80;

function countCodepoints(value: string): number {
  return [...value].length;
}

export type PublicMessagesSectionProps = {
  publicId: string;
  commentsEnabled: boolean;
  contentDirection: "auto" | "ltr" | "rtl";
};

export function PublicMessagesSection({
  publicId,
  commentsEnabled,
  contentDirection,
}: PublicMessagesSectionProps) {
  const { history, send, submit } = usePublicShareMessages(publicId, commentsEnabled);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [justSent, setJustSent] = useState(false);

  if (!commentsEnabled) {
    return null;
  }

  const sending = send.status === "pending";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending) return;

    setJustSent(false);

    const trimmedBody = body.trim();
    const trimmedName = name.trim();

    if (countCodepoints(trimmedBody) < 1) {
      setValidationError("Enter a message.");
      return;
    }
    if (countCodepoints(body) > BODY_MAX_CODEPOINTS) {
      setValidationError("Message must be 4,000 characters or fewer.");
      return;
    }
    if (countCodepoints(trimmedName) > NAME_MAX_CODEPOINTS) {
      setValidationError("Name must be 80 characters or fewer.");
      return;
    }

    setValidationError(null);

    const result = await submit(
      trimmedName.length > 0 ? { body, authorDisplayName: trimmedName } : { body }
    );

    if (result.ok) {
      setBody("");
      // Name is intentionally preserved for convenience during the
      // current page session -- only the message body is cleared.
      setJustSent(true);
    }
  }

  return (
    <section dir={contentDirection === "auto" ? undefined : contentDirection} style={clientShareSectionStyle} aria-label="Messages">
      <h2 style={clientShareSectionLabelStyle}>Messages</h2>

      <MessageHistory history={history} />

      <form className="tt-client-share-message-form" onSubmit={handleSubmit} style={formStyle}>
        <Input label="Your name (optional)" id="public-message-name" type="text" value={name}
          maxLength={400} onChange={(event) => setName(event.target.value)} disabled={sending}
          style={name.trim() ? undefined : emptyControlStyle} />
        <Textarea label="Message" id="public-message-body" value={body}
          onChange={(event) => {
            setBody(event.target.value);
            setJustSent(false);
          }}
          disabled={sending} rows={4} style={body.trim() ? undefined : emptyControlStyle} />

        {validationError ? (
          <p role="alert" style={errorTextStyle}>
            <bdi dir="ltr">{validationError}</bdi>
          </p>
        ) : send.status === "error" ? (
          <p role="alert" style={errorTextStyle}>
            <bdi dir="ltr">{send.error}</bdi>
          </p>
        ) : justSent ? (
          <p role="status" style={successTextStyle}>
            <bdi dir="ltr">Message sent.</bdi>
          </p>
        ) : null}

        <Button type="submit" loading={sending} style={{ justifySelf: "start" }}>
          {sending ? "Sending…" : "Send message"}
        </Button>
      </form>
    </section>
  );
}

function MessageHistory({
  history,
}: {
  history: ReturnType<typeof usePublicShareMessages>["history"];
}) {
  if (history.status === "loading" || history.status === "idle") {
    return (
      <p role="status" style={mutedTextStyle}>
        <bdi dir="ltr">Loading messages…</bdi>
      </p>
    );
  }

  if (history.status === "error") {
    return (
      <p role="alert" style={errorTextStyle}>
        <bdi dir="ltr">{history.error}</bdi>
      </p>
    );
  }

  if (history.messages.length === 0) {
    return <p style={mutedTextStyle}><bdi dir="ltr">No messages yet.</bdi></p>;
  }

  return (
    <ul style={messageListStyle} aria-label="Message history">
      {history.messages.map((message, index) => (
        <li key={index} style={messageItemStyle}>
          <MessageBubble message={message} />
        </li>
      ))}
    </ul>
  );
}

function MessageBubble({ message }: { message: PublicShareMessage }) {
  // Phase 7C -- same anti-impersonation treatment as the owner-side
  // history: authorType is server-controlled and authoritative;
  // authorDisplayName is unverified client input. The trusted role
  // ("Client"/"Project team") is always the fixed, client-supplied-name-
  // never-affects-it label; any client-supplied name is appended only as
  // a secondary, visually subordinate detail -- so a client cannot type
  // "Project team", the real owner's name, "Support", etc. and have it
  // read as the trusted role itself. This matters more here than
  // owner-side, since multiple people may view the same public page.
  const isClient = message.authorType === "client";
  const clientDisplayName = isClient ? message.authorDisplayName?.trim() || null : null;
  const authorLabel = isClient ? "Client" : "Project team";

  return (
    <div style={{ ...messageBubbleStyle, background: isClient ? "var(--tt-ai-soft)" : "var(--tt-bg)" }}>
      <div style={messageMetaStyle}>
        <span style={messageAuthorStyle}>
          {authorLabel}
          {clientDisplayName ? (
            <span dir="auto" style={messageAuthorNameStyle}>
              {" · "}
              {clientDisplayName}
            </span>
          ) : null}
        </span>
        <time style={messageTimeStyle} dateTime={message.createdAt}>
          {formatMessageTime(message.createdAt)}
        </time>
      </div>
      <p dir="auto" style={messageBodyStyle}>
        {message.body}
      </p>
    </div>
  );
}

function formatMessageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

const mutedTextStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-text-3)",
};

const messageListStyle: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: 8,
};

const messageItemStyle: CSSProperties = {
  minWidth: 0,
};

const messageBubbleStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  padding: 12,
  borderRadius: "var(--tt-radius-card)",
  minWidth: 0,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const messageMetaStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 8,
  flexWrap: "wrap",
};

const messageAuthorStyle: CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--tt-ink)",
};

// Phase 7C -- visually subordinate to the trusted role label it always
// follows -- see this file's own MessageBubble comment.
const messageAuthorNameStyle: CSSProperties = {
  fontWeight: 400,
  color: "var(--tt-text-3)",
};

const messageTimeStyle: CSSProperties = {
  fontSize: 13,
  color: "var(--tt-text-3)",
  whiteSpace: "nowrap",
};

const messageBodyStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  color: "var(--tt-text-2)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

const formStyle: CSSProperties = {
  display: "grid",
  gap: 12,
  paddingTop: 8,
  borderTop: `1px solid var(--tt-divider)`,
};

const emptyControlStyle: CSSProperties = { direction: "inherit" };

const errorTextStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-danger-on-soft)",
  background: "var(--tt-danger-soft)",
  padding: 10,
  borderRadius: "var(--tt-radius-button)",
};

const successTextStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-success-on-soft)",
};
