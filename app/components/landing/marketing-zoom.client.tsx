"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import type { ProductShotImage } from "@/lib/marketing/product-shots";

type ZoomableShotProps = Readonly<{
  /** Accessible name of the trigger, e.g. "Open the Today screenshot full screen". */
  triggerLabel: string;
  /** Accessible name of the dialog. */
  dialogLabel: string;
  /** A real screenshot, when one exists. */
  image?: ProductShotImage | null;
  /** Load the screenshot eagerly (hero only). */
  priority?: boolean;
  /** Responsive `sizes` for the screenshot. */
  sizes?: string;
  /** Code-drawn stand-in, used when there is no screenshot yet. */
  children?: ReactNode;
  className?: string;
}>;

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

export function ZoomableShot({
  triggerLabel,
  dialogLabel,
  image = null,
  priority = false,
  sizes = "(max-width: 760px) 100vw, 640px",
  children,
  className,
}: ZoomableShotProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    // Return focus to the control that opened the dialog.
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  return (
    <div className={["mk-zoom", className].filter(Boolean).join(" ")}>
      <div className="mk-zoom-media">
        {image ? (
          <Image
            src={image.src}
            width={image.width}
            height={image.height}
            alt={image.alt}
            sizes={sizes}
            priority={priority}
            className="mk-zoom-image"
          />
        ) : (
          <div aria-hidden="true">{children}</div>
        )}
      </div>
      <button
        ref={triggerRef}
        type="button"
        className="mk-zoom-trigger"
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="mk-zoom-hint">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
          Full screen
        </span>
      </button>
      {open ? (
        <ZoomDialog label={dialogLabel} onClose={close}>
          {image ? (
            <Image
              src={image.src}
              width={image.width}
              height={image.height}
              alt={image.alt}
              sizes="94vw"
              className="mk-lightbox-image"
            />
          ) : (
            <div className="mk-lightbox-panel" aria-hidden="true">
              {children}
            </div>
          )}
        </ZoomDialog>
      ) : null}
    </div>
  );
}

function ZoomDialog({
  label,
  onClose,
  children,
}: Readonly<{ label: string; onClose: () => void; children: ReactNode }>) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const { body, documentElement } = document;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;
    const scrollbar = window.innerWidth - documentElement.clientWidth;

    body.style.overflow = "hidden";

    if (scrollbar > 0) {
      body.style.paddingRight = `${scrollbar}px`;
    }

    closeRef.current?.focus();

    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab" || dialogRef.current === null) {
        return;
      }

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (first === undefined || last === undefined) {
        event.preventDefault();
        return;
      }

      const active = document.activeElement;

      if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      ref={dialogRef}
      className="mk mk-lightbox"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <h2 id={titleId} className="sr-only">
        {label}
      </h2>
      <div className="mk-lightbox-body">{children}</div>
      <button
        ref={closeRef}
        type="button"
        className="mk-lightbox-close"
        aria-label="Close full screen"
        onClick={onClose}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>,
    document.body
  );
}
