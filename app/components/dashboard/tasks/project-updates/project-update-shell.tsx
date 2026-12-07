"use client";

import type { ComponentProps } from "react";
import { ClientAvatar } from "@/app/components/ui/client-avatar";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";
import type { TaskProjectGroup } from "../task-types";
import type { ProjectUpdateFormState } from "./project-update-types";
import ProjectUpdateInputCard from "./project-update-input-card";
import ProjectUpdateReviewCard from "./project-update-review-card";
import { ProjectUpdateSaved } from "./project-update-saved";
import { isApplyableProjectUpdateItem } from "./project-update-ui-types";
import "../../extract/round-b.css";

type ProjectUpdateModalProps = Omit<ComponentProps<typeof ProjectUpdateInputCard>, "isBusy" | "form"> & {
  isOpen: boolean;
  project: TaskProjectGroup | null;
  form: ProjectUpdateFormState;
  isBusy: boolean;
  onClose: () => void;
  onAnalyzeUpdate: () => void;
  onApplySelectedChanges: () => void;
  onToggleSuggestedItem: (itemId: string) => void;
  onUpdateSuggestedItemValue: (itemId: string, field: string, value: string) => void;
  onResolveDeadline?: ComponentProps<typeof ProjectUpdateReviewCard>["onResolveDeadline"];
  onUndo?: () => Promise<void>;
  onShare?: () => void;
};

export default function ProjectUpdateModalV2({
  isOpen, project, form, isBusy, onClose, onAnalyzeUpdate, onApplySelectedChanges,
  onToggleSuggestedItem, onUpdateSuggestedItemValue, onResolveDeadline, onUndo, onShare, ...inputProps
}: ProjectUpdateModalProps) {
  const result = form.analysisResult;
  const selected = new Set(form.selectedItemIds);
  const count = result?.items.filter(item => selected.has(item.id) && isApplyableProjectUpdateItem(item)).length ?? 0;
  const applied = result?.items.filter(item => item.status === "applied") ?? [];
  const canAnalyze = form.inputMethod === "image" ? Boolean(form.selectedImage) : Boolean(form.rawInput.trim());
  const saved = Boolean(result && form.applySuccessMessage);
  const close = () => { if (!isBusy) onClose(); };
  const title = saved ? applied.length + (applied.length === 1 ? " change saved" : " changes saved") : "Client update";

  return <Dialog open={isOpen} onClose={close} title={title} closeLabel="Close client update modal"
    className={saved ? "" : "tt-client-update-dialog"}>
    {saved && result ? <ProjectUpdateSaved key={result.update.id} updateId={result.update.id} items={applied}
      undoAvailable={form.undoAvailable} onUndo={onUndo} onShare={onShare} onClose={close} /> :
      <div className="tt-round-b-stack">
        {project && <p className="tt-client-update-context">
          <ClientAvatar name={project.clientName || ""} clientId={project.project?.client_id} />
          <bdi dir="auto">{project.clientName}</bdi><span aria-hidden="true">·</span><bdi dir="auto">{project.projectTitle}</bdi>
        </p>}
        <div className="tt-client-update-grid">
          <ProjectUpdateInputCard form={form} isBusy={isBusy} {...inputProps} />
          <ProjectUpdateReviewCard form={form} isBusy={isBusy} onToggleSuggestedItem={onToggleSuggestedItem}
            onUpdateSuggestedItemValue={onUpdateSuggestedItemValue} onResolveDeadline={onResolveDeadline}
            manualTasks={(project?.subtasks ?? []).filter(task => !task.deleted_at && !task.is_archived)} />
        </div>
        <footer className="tt-client-update-footer">
          <Button variant="secondary" disabled={isBusy} onClick={close}>Cancel</Button>
          {result ? <Button loading={form.isApplying} disabled={!count || isBusy} onClick={onApplySelectedChanges}>
            {form.isApplying ? "Applying…" : "Save " + count + (count === 1 ? " change" : " changes")}
          </Button> : <Button loading={form.isAnalyzing} disabled={!canAnalyze || isBusy} onClick={onAnalyzeUpdate}>
            {form.isAnalyzing ? "Analyzing…" : "Analyze update"}
          </Button>}
        </footer>
      </div>}
  </Dialog>;
}
