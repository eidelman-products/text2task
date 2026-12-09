import { Fragment, useState, type FocusEvent } from "react";
import { Card, Disclosure } from "@/app/components/ui/primitives";
import type { ReviewFieldKind, SourceMark } from "./review-evidence";

export function useReviewLinks() {
  const [hovered, setHovered] = useState<string[]>([]);
  const [focused, setFocused] = useState<string[]>([]);
  const active = new Set([...hovered, ...focused]);

  function connect(fields: string[], kind: ReviewFieldKind) {
    return {
      "data-review-kind": kind,
      "data-linked": fields.some((field) => active.has(field)),
      onPointerEnter: () => setHovered(fields),
      onPointerLeave: () => setHovered([]),
      onFocus: () => setFocused(fields),
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused([]);
      },
    };
  }

  return connect;
}

export type ConnectReviewField = ReturnType<typeof useReviewLinks>;

export function focusMatchingField(fields: string[]) {
  for (const id of fields) {
    const target = document.getElementById(id);
    const disclosure = target?.closest("details");
    if (disclosure) disclosure.open = true;
    const control = target?.querySelector<HTMLElement>("button:not(:disabled), summary, input:not(:disabled)");
    if (control) {
      control.focus();
      break;
    }
  }
}

export function RequestReviewSource({ text, imageName, marks, connect }: {
  text: string;
  imageName?: string;
  marks: SourceMark[];
  connect: ConnectReviewField;
}) {
  const message = text ? <p className="tt-review-message" dir="auto">
    {marks.map(({ start, end, kind, fields }, index) => <Fragment key={start}>
      {text.slice(marks[index - 1]?.end ?? 0, start)}
      <button type="button" className="tt-focus tt-review-mark" aria-controls={fields.join(" ")}
        {...connect(fields, kind)} onClick={() => focusMatchingField(fields)}>
        {text.slice(start, end)}
      </button>
    </Fragment>)}
    {text.slice(marks.at(-1)?.end ?? 0)}
  </p> : <p>No readable text was found in the screenshot.</p>;

  return <aside className="tt-review-source-slot" aria-label="Request source"><Card className="tt-review-source">
    <div className="tt-review-source-desktop">
      <h2 className="tt-heading">{imageName ? "Screenshot transcription" : "Original message"}</h2>
      {imageName && <p className="tt-review-subtle" dir="auto">{imageName}</p>}
      {message}
    </div>
    <div className="tt-review-source-mobile">
      <Disclosure label="Show original message">
        {imageName && <p className="tt-review-subtle" dir="auto">Screenshot transcription · {imageName}</p>}
        {message}
      </Disclosure>
    </div>
  </Card></aside>;
}
