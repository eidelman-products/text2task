import { Button, Card } from "@/app/components/ui/primitives";
import type { TaskArchiveView } from "./task-types";
import type { BulkPendingAction } from "./use-task-bulk-actions";

type TasksBulkBarProps = {
  selectedCount: number;
  archiveView: TaskArchiveView;
  pendingBulkAction: BulkPendingAction;
  onBulkStatus: (nextStatus: string) => Promise<void> | void;
  onBulkArchive: () => Promise<void> | void;
  onBulkRestore: () => Promise<void> | void;
  onOpenBulkDeleteConfirm: () => void;
  onClearSelection: () => void;
};

export default function TasksBulkBar({
  selectedCount, archiveView, pendingBulkAction, onBulkStatus, onBulkArchive,
  onBulkRestore, onOpenBulkDeleteConfirm, onClearSelection,
}: TasksBulkBarProps) {
  if (selectedCount === 0) return null;

  const busy = Boolean(pendingBulkAction);
  const archived = archiveView === "archived";
  return (
    <Card className="tt-project-bulk">
      <strong>{selectedCount} {selectedCount === 1 ? "task" : "tasks"} selected</strong>
      {archived ? (
        <Button variant="secondary" size="sm" loading={pendingBulkAction === "restore"} disabled={busy}
          onClick={onBulkRestore}>Restore selected</Button>
      ) : (
        <>
          <Button variant="secondary" size="sm" loading={pendingBulkAction === "mark_done"} disabled={busy}
            onClick={() => onBulkStatus("Done")}>Mark done</Button>
          <Button variant="secondary" size="sm" loading={pendingBulkAction === "mark_in_progress"} disabled={busy}
            onClick={() => onBulkStatus("In Progress")}>Mark in progress</Button>
          <Button variant="secondary" size="sm" loading={pendingBulkAction === "archive"} disabled={busy}
            onClick={onBulkArchive}>Archive selected</Button>
        </>
      )}
      <Button variant="text" size="sm" disabled={busy} onClick={onClearSelection}>Clear</Button>
      <details>
        <summary className="tt-button tt-focus" data-variant="text" data-size="sm" aria-label="More bulk actions">⋯</summary>
        <Button variant="danger" size="sm" loading={pendingBulkAction === "delete"} disabled={busy}
          onClick={onOpenBulkDeleteConfirm}>
          Delete selected
        </Button>
      </details>
    </Card>
  );
}
