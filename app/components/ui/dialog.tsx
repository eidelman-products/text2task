"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "./primitives";

export function Dialog({
  id,
  open,
  onClose,
  title,
  description,
  className = "",
  closeLabel = "Close",
  children,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  className?: string;
  closeLabel?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open]);

  function wrapFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex]',
    )).filter((element) =>
      element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0,
    );
    const first = elements[0];
    const last = elements.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return (
    <dialog
      id={id}
      ref={ref}
      className={`tt-dialog ${className}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={wrapFocus}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="tt-dialog-inner">
          <header className="tt-dialog-header">
            <h2 id={titleId} className="tt-heading" dir="auto">{title}</h2>
            <Button variant="text" className="tt-dialog-close" aria-label={closeLabel} onClick={onClose}>
              ×
            </Button>
          </header>
          {description && <p id={descriptionId} className="tt-dialog-description" dir="auto">{description}</p>}
          {children}
        </div>
      )}
    </dialog>
  );
}
