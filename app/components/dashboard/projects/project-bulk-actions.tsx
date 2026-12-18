import { useRef, useState } from "react";
import { Dialog } from "@/app/components/ui/dialog";
import { Button, Card } from "@/app/components/ui/primitives";
import { showToast } from "@/app/components/ui/toast";
import type { TaskProjectGroup } from "../tasks/task-types";
import { requestProjectStatus } from "./use-project-status-move";

type Action = "archive" | "restore" | "soft_delete" | "Done" | "In Progress";
type Selection = { projects: TaskProjectGroup[]; scope: string; busy: boolean; refresh: () => Promise<void> | void };

class SelectionError extends Error {}

async function postAction(path: string, body: object) {
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok || !(await response.json()).ok) throw new Error("Project action failed");
}

async function applyAction(action: Action, projects: TaskProjectGroup[]) {
  const ids = projects.flatMap(project => project.project_id ? [project.project_id] : []);
  const legacy = projects.filter(project => !project.project_id);
  const taskIds = legacy.flatMap(project => project.taskIds);
  if (ids.length > 100 || taskIds.length > 500) {
    throw new SelectionError("Select up to 100 projects and 500 standalone tasks at a time.");
  }
  if (action === "Done" || action === "In Progress") {
    // Project status belongs to the project. Only legacy groups store it on tasks.
    let failed = 0;
    for (let i = 0; i < ids.length; i += 4) {
      const results = await Promise.allSettled(ids.slice(i, i + 4).map(id => requestProjectStatus(id, action)));
      failed += results.filter(result => result.status === "rejected").length;
    }
    if (taskIds.length) {
      try {
        await postAction("/api/tasks/bulk-status", { taskIds, status: action });
      } catch {
        failed += legacy.length;
      }
    }
    if (failed) throw new SelectionError(`Status update failed for ${failed} of ${projects.length} projects.`);
    return;
  }
  await postAction("/api/projects/bulk-action", {
    action,
    targets: projects.map(project => project.project_id
      ? { kind: "project", projectId: project.project_id }
      : { kind: "legacy_task_group", taskIds: project.taskIds }),
  });
}

export function useProjectBulkActions({ projects, scope, busy, refresh }: Selection) {
  const [keys, setKeys] = useState<string[]>([]);
  const [previousScope, setPreviousScope] = useState(scope);
  const [confirm, setConfirm] = useState<"archive" | "soft_delete" | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const selectedKeys = new Set(keys);
  const selected = projects.filter(project => selectedKeys.has(project.key));
  const all = projects.length > 0 && selected.length === projects.length;
  const disabled = busy || pending;

  if (previousScope !== scope || selected.length !== keys.length) {
    setPreviousScope(scope);
    setKeys(previousScope !== scope ? [] : selected.map(project => project.key));
    setConfirm(null);
  }

  function clear() {
    setKeys([]);
    setConfirm(null);
    requestAnimationFrame(() => document.getElementById("projects-title")?.focus());
  }

  async function run(action: Action) {
    if (!selected.length || disabled || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      await applyAction(action, selected);
      clear();
      showToast(action === "archive" ? "Projects archived" : action === "soft_delete" ? "Projects deleted" :
        action === "restore" ? "Projects restored" : "Project status updated", "success");
    } catch (error) {
      setConfirm(null);
      requestAnimationFrame(() => document.getElementById("projects-title")?.focus());
      showToast(error instanceof SelectionError
        ? error.message : "Could not update selected projects. Check your selection and try again.", "error");
    } finally {
      try {
        await refresh();
      } catch {
        showToast("Refresh Projects to see the latest changes.", "info");
      }
      inFlight.current = false;
      setPending(false);
    }
  }

  const count = selected.length;
  const label = count + (count === 1 ? " project" : " projects");
  const verb = confirm === "archive" ? "Archive" : "Delete";
  return {
    disabled,
    checked: (key: string) => selectedKeys.has(key),
    toggle: (key: string) => setKeys(current => current.includes(key) ? current.filter(k => k !== key) : [...current, key]),
    selectAll: <input type="checkbox" className="tt-focus tt-project-checkbox" aria-label="Select all visible projects"
      ref={input => { if (input) input.indeterminate = count > 0 && !all; }}
      checked={all} disabled={disabled} onChange={() => setKeys(all ? [] : projects.map(project => project.key))} />,
    bar: (archived: boolean) => count > 0 && <Card className="tt-project-bulk">
      <strong role="status">{label} selected</strong>
      {archived ? <Button variant="secondary" size="sm" disabled={disabled} onClick={() => run("restore")}>Restore selected</Button> : <>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => run("Done")}>Mark done</Button>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => run("In Progress")}>Mark in progress</Button>
      </>}
      <div className="tt-bulk-destructive">
        {!archived && <Button variant="secondary" size="sm" disabled={disabled} onClick={() => setConfirm("archive")}>Archive selected</Button>}
        <Button variant="danger" size="sm" disabled={disabled} onClick={() => setConfirm("soft_delete")}>Delete selected</Button>
      </div>
      <Button variant="text" size="sm" disabled={disabled} onClick={clear}>Clear</Button>
      <Dialog open={Boolean(confirm)} title={verb + " " + label + "?"} closeDisabled={pending}
        onClose={() => setConfirm(null)} footer={<>
          <Button variant="secondary" disabled={pending} onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant={confirm === "archive" ? "primary" : "danger"} disabled={disabled}
            onClick={() => confirm && run(confirm)}>{verb} projects</Button>
        </>}>
        <p>{verb} the selected projects and all their tasks?</p>
      </Dialog>
    </Card>,
  };
}
