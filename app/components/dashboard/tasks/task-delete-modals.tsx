import type { ReactNode } from "react";
import { Button } from "@/app/components/ui/primitives";
import { Dialog } from "@/app/components/ui/dialog";
import type { TaskRow } from "./task-types";

type TaskDeleteModalsProps = {
  singleDeleteTask: TaskRow | null;
  projectDeleteTarget: { projectId: string; title: string } | null;
  showBulkDeleteConfirm: boolean;
  isSingleDeleting: boolean;
  isProjectDeleting: boolean;
  isBulkDeleting: boolean;
  onCloseSingleDeleteConfirm: () => void;
  onConfirmSinglePermanentDelete: () => Promise<void> | void;
  onCloseProjectDeleteConfirm: () => void;
  onConfirmProjectDelete: () => Promise<void> | void;
  onCloseBulkDeleteConfirm: () => void;
  onConfirmBulkPermanentDelete: () => Promise<void> | void;
};

function DeleteDialog({ title, open, busy, confirmLabel, onClose, onConfirm, children }: {
  title: string;
  open: boolean;
  busy: boolean;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} title={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="tt-project-actions-dialog">
        <p>{children}</p>
        <div className="tt-project-action-buttons">
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export default function TaskDeleteModals(props: TaskDeleteModalsProps) {
  return (
    <>
      <DeleteDialog title="Delete permanently?" open={Boolean(props.singleDeleteTask)}
        busy={props.isSingleDeleting} confirmLabel="Delete forever"
        onClose={props.onCloseSingleDeleteConfirm} onConfirm={props.onConfirmSinglePermanentDelete}>
        <strong dir="auto">{props.singleDeleteTask?.task || "This task"}</strong> will be permanently deleted from your Archive. This cannot be undone.
      </DeleteDialog>

      <DeleteDialog title="Delete project?" open={Boolean(props.projectDeleteTarget)}
        busy={props.isProjectDeleting} confirmLabel="Delete project"
        onClose={props.onCloseProjectDeleteConfirm} onConfirm={props.onConfirmProjectDelete}>
        <strong dir="auto">{props.projectDeleteTarget?.title}</strong> and its subtasks will be deleted. This cannot be undone.
      </DeleteDialog>

      <DeleteDialog title="Delete selected work?" open={props.showBulkDeleteConfirm}
        busy={props.isBulkDeleting} confirmLabel="Delete selected"
        onClose={props.onCloseBulkDeleteConfirm} onConfirm={props.onConfirmBulkPermanentDelete}>
        The selected projects or tasks will be deleted. This cannot be undone.
      </DeleteDialog>
    </>
  );
}
