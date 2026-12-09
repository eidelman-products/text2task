import { useId, type ComponentProps, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "text" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  type = "button",
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || props["aria-busy"]}
      className={`tt-button tt-focus ${className}`}
      data-variant={variant}
      data-size={size}
    >
      {loading && <span className="tt-spinner" aria-hidden="true" />}
      <span dir="auto">{children}</span>
    </button>
  );
}

export function Card({ className = "", interactive = false, ...props }: ComponentProps<"div"> & { interactive?: boolean }) {
  return <div {...props} className={`tt-card ${interactive ? "tt-interactive-surface " : ""}${className}`} />;
}

export function Checkbox({ className = "", ...props }: Omit<ComponentProps<"input">, "type">) {
  return <input {...props} type="checkbox" className={`tt-checkbox tt-focus ${className}`} />;
}

export function Disclosure({ label, children, className = "", ...props }:
  ComponentProps<"details"> & { label: ReactNode }) {
  return <details {...props} className={`tt-disclosure ${className}`}>
    <summary className="tt-focus"><span className="tt-disclosure-chevron" aria-hidden="true" />{label}</summary>
    {children}
  </details>;
}

const statusLabels = {
  "not-started": "Not started",
  "in-progress": "In progress",
  "waiting-on-client": "Waiting on client",
  done: "Done",
};

export function StatusPill({ status, label }: { status: keyof typeof statusLabels; label?: string }) {
  return (
    <span className="tt-status" data-status={status}>
      <span className="tt-status-dot" aria-hidden="true" />
      {label ?? statusLabels[status]}
    </span>
  );
}

export function ProgressBar({
  value,
  max,
  label,
  showValue = true,
}: {
  value: number;
  max: number;
  label: string;
  showValue?: boolean;
}) {
  const total = Number.isFinite(max) && max > 0 ? max : 0;
  const completed = Number.isFinite(value) ? Math.min(total, Math.max(0, value)) : 0;
  return (
    <div className="tt-progress">
      <progress aria-label={label} value={completed} max={total || 1} />
      {showValue && <span aria-hidden="true">{completed} / {total}</span>}
    </div>
  );
}

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  hideLabel?: boolean;
};

function Field({
  id,
  label,
  hint,
  error,
  hideLabel,
  children,
}: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="tt-field">
      <label htmlFor={id} dir="auto" className={hideLabel ? "sr-only" : undefined}>{label}</label>
      {children}
      {hint && <span className="tt-field-message" id={`${id}-hint`} dir="auto">{hint}</span>}
      {error && <span className="tt-field-message tt-field-error" id={`${id}-error`} dir="auto">{error}</span>}
    </div>
  );
}

function useControlProps(
  { id, className = "", ...props }: {
    id?: string;
    className?: string;
    "aria-describedby"?: string;
    "aria-invalid"?: ComponentProps<"input">["aria-invalid"];
  },
  { hint, error }: FieldProps,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return {
    id: fieldId,
    className: `tt-control tt-focus ${className}`,
    "aria-describedby": [
      props["aria-describedby"],
      hint && `${fieldId}-hint`,
      error && `${fieldId}-error`,
    ].filter(Boolean).join(" ") || undefined,
    "aria-invalid": error ? true : props["aria-invalid"],
  };
}

export function Input({ label, hint, error, hideLabel, leadingIcon, dir = "auto", ...props }:
  FieldProps & ComponentProps<"input"> & { leadingIcon?: ReactNode }) {
  const control = useControlProps(props, { label, hint, error });
  const input = <input {...props} {...control} dir={dir} />;
  return (
    <Field id={control.id} label={label} hint={hint} error={error} hideLabel={hideLabel}>
      {leadingIcon ? <div className="tt-input-with-icon">
        <span aria-hidden="true">{leadingIcon}</span>{input}
      </div> : input}
    </Field>
  );
}

export function Textarea({ label, hint, error, dir = "auto", ...props }: FieldProps & ComponentProps<"textarea">) {
  const control = useControlProps(props, { label, hint, error });
  return (
    <Field id={control.id} label={label} hint={hint} error={error}>
      <textarea {...props} {...control} dir={dir} />
    </Field>
  );
}

export function Select({ label, hint, error, dir = "auto", ...props }: FieldProps & ComponentProps<"select">) {
  const control = useControlProps(props, { label, hint, error });
  return (
    <Field id={control.id} label={label} hint={hint} error={error}>
      <select {...props} {...control} dir={dir} />
    </Field>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="tt-empty">
      <h3 className="tt-heading" dir="auto">{title}</h3>
      {description && <p dir="auto">{description}</p>}
      {action && <div className="tt-empty-action">{action}</div>}
    </div>
  );
}
