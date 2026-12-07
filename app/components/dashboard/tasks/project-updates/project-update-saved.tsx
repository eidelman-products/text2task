"use client";

import { useState } from "react";
import { Button } from "@/app/components/ui/primitives";
import { showToast } from "@/app/components/ui/toast";
import type { SuggestedProjectUpdateItem } from "./project-update-types";
import { getProjectUpdateChangeTitle } from "./project-update-review-card";

export function ProjectUpdateSaved({ updateId, items, undoAvailable, onUndo, onShare, onClose }: {
  updateId: string;
  items: SuggestedProjectUpdateItem[];
  undoAvailable?: boolean;
  onUndo?: () => Promise<void>;
  onShare?: () => void;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState("");

  async function undo() {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/project-updates/undo", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectUpdateId: updateId }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        throw new Error(body && typeof body === "object" && "error" in body && typeof body.error === "string"
          ? body.error : "Could not undo these changes.");
      }
      setUndone(true);
      showToast("Client update undone", "success");
      try { await onUndo?.(); } catch { showToast("Refresh to see the restored project.", "info"); }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not undo these changes.");
    } finally { setPending(false); }
  }

  return <div className="tt-round-b-stack">
    {undone ? <p role="status">The previous project values were restored.</p> : <>
      <ul>{items.map(item => <li key={item.id} dir="auto">{getProjectUpdateChangeTitle(item)}</li>)}</ul>
      {onShare && <p>Let your client know what changed.</p>}
    </>}
    {error && <p role="alert" className="tt-round-b-error">{error}</p>}
    <div className="tt-round-b-actions">
      {onShare && !undone && <Button disabled={pending} onClick={onShare}>Share update</Button>}
      {undoAvailable && !undone && <Button variant="secondary" loading={pending} onClick={() => void undo()}>Undo</Button>}
      <Button variant="text" disabled={pending} onClick={onClose}>Done</Button>
    </div>
  </div>;
}
