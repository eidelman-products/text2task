"use client";

import type { CSSProperties } from "react";

import { Button } from "@/app/components/ui/primitives";

/**
 * Shared two-step confirm control: a single button that, on first click,
 * reveals an explicit confirm/cancel pair (optionally preceded by a
 * warning line) rather than acting immediately. Originally local to
 * share-link-panel.tsx (Phase 2A's Disable/Revoke); extracted here so
 * Phase 2C's Remove PIN, Remove expiry and Rotate can reuse the exact
 * same destructive-confirmation pattern instead of inventing a second
 * modal/confirmation system.
 */
export type ConfirmableActionButtonProps = {
  label: string;
  confirmLabel: string;
  isConfirming: boolean;
  loading: boolean;
  disabled: boolean;
  variant: "secondary" | "danger";
  onClick: () => void;
  onCancel: () => void;
  warning?: string;
};

export function ConfirmableActionButton({
  label,
  confirmLabel,
  isConfirming,
  loading,
  disabled,
  variant,
  onClick,
  onCancel,
  warning,
}: ConfirmableActionButtonProps) {
  if (!isConfirming) {
    return (
      <Button variant={variant} onClick={onClick} disabled={disabled}>
        {label}
      </Button>
    );
  }

  return (
    <div className="tt-share-confirm">
      {warning ? <p role="alert" style={warningTextStyle}>{warning}</p> : null}
      <div className="tt-share-row">
        <Button
          variant={variant}
          onClick={onClick}
          loading={loading}
          disabled={disabled}
        >
          {confirmLabel}
        </Button>
        <Button variant="text" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

const warningTextStyle: CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--tt-warning-on-soft)",
};
