/**
 * Shared loading state: a small spinner and a short label, announced politely
 * to screen readers. Use it inside a card or a page section while data loads.
 */
export function LoadingState({ label = "Loading…", className = "" }: { label?: string; className?: string }) {
  return (
    <div className={`tt-loading ${className}`} role="status" aria-live="polite">
      <span className="tt-spinner" aria-hidden="true" />
      <span dir="auto">{label}</span>
    </div>
  );
}
