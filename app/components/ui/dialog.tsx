"use client";

import { useEffect, useId, useRef, type RefObject, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "./primitives";

export function Dialog({
  id,
  open,
  onClose,
  title,
  subtitle,
  description,
  className = "",
  closeLabel = "Close",
  footer,
  initialFocusRef,
  triggerRef,
  closeDisabled = false,
  children,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  description?: string;
  className?: string;
  closeLabel?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null>;
  closeDisabled?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const trigger = triggerRef?.current ?? document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open, triggerRef]);

  useEffect(() => {
    if (open) initialFocusRef?.current?.focus();
  }, [initialFocusRef, open]);

  function wrapFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    if (event.target instanceof Element && event.target.closest('dialog, [role="dialog"]') !== event.currentTarget) return;
    const elements = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, summary, [tabindex]',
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
      data-has-footer={footer != null || undefined}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.stopPropagation();
        event.preventDefault();
        if (!closeDisabled) onClose();
      }}
      onKeyDown={wrapFocus}
      onClick={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      {open && (
        <div className="tt-dialog-inner">
          <header className="tt-dialog-header" dir={subtitle ? "ltr" : undefined}>
            <div style={{ minWidth: 0 }}>
              <h2 id={titleId} className="tt-heading" dir="auto">{title}</h2>
              {subtitle}
            </div>
            <Button variant="text" className="tt-dialog-close" aria-label={closeLabel} onClick={onClose} disabled={closeDisabled}>
              ×
            </Button>
          </header>
          {footer != null ? <>
            <div className="tt-dialog-body">
              {description && <p id={descriptionId} className="tt-dialog-description" dir="auto">{description}</p>}
              {children}
            </div>
            <footer className="tt-dialog-footer">{footer}</footer>
          </> : <>
            {description && <p id={descriptionId} className="tt-dialog-description" dir="auto">{description}</p>}
            {children}
          </>}
        </div>
      )}
    </dialog>
  );
}
