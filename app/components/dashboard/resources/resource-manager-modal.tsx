"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/app/components/ui/dialog";
import { Button, EmptyState, Input, Select, Textarea } from "@/app/components/ui/primitives";
import { useTrackProductView } from "@/lib/activity/use-track-product-view.client";
import { shareLinkManagementStateResponseSchema } from "@/lib/share/share-contracts";
import {
  createLinkResource, createNoteResource, deleteTaskResource, fetchTaskResources, formatResourceFileSize,
  getResourceIcon, getResourceTypeLabel, getTaskResourceFileUrl, isFileResource, isLinkResource, isNoteResource,
  updateTaskResource, uploadAndCreateFileResource, type TaskResource, type TaskResourceType,
} from "./resource-api";
import "../extract/round-b.css";

type Props = {
  isOpen: boolean;
  title?: string;
  subtitle?: string;
  projectId?: string | null;
  taskId?: number | null;
  onClose: () => void;
  onResourcesChanged?: (resources: TaskResource[]) => void;
};

const types = {
  link: ["link", "website", "reference", "brief"],
  file: ["file", "image", "logo", "banner", "document", "brief", "reference"],
} as const;

type Draft =
  | { kind: "link"; title: string; url: string; type: TaskResourceType }
  | { kind: "file"; title: string; notes: string; file: File; type: TaskResourceType }
  | { kind: "note"; title: string; notes: string; id?: string };

function errorText(error: unknown) { return error instanceof Error ? error.message : "Could not save this resource."; }

export default function ResourceManagerModal({ isOpen, ...props }: Props) {
  return isOpen ? <ResourceManager key={props.projectId ?? props.taskId ?? "resources"} {...props} /> : null;
}

function ResourceManager({ projectId, taskId, onClose, onResourcesChanged }: Omit<Props, "isOpen">) {
  const [items, setItems] = useState<TaskResource[]>([]);
  const [shared, setShared] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<TaskResource | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const target = { project_id: projectId, task_id: taskId };

  useTrackProductView({ eventName: "project_resources_viewed", route: "/dashboard", entityType: "project",
    entityId: projectId ?? "", active: Boolean(projectId) });
  useEffect(() => {
    const abort = new AbortController();
    void fetchTaskResources({ project_id: projectId, task_id: taskId }).then(
      (resources) => { if (!abort.signal.aborted) setItems(resources); },
      (cause) => { if (!abort.signal.aborted) setError(errorText(cause)); },
    ).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    if (projectId) {
      void fetch("/api/share-links?" + new URLSearchParams({ projectId }), { signal: abort.signal })
        .then(async response => {
          if (!response.ok) return;
          const parsed = shareLinkManagementStateResponseSchema.safeParse(await response.json());
          if (!abort.signal.aborted && parsed.success && parsed.data.ok && parsed.data.data.link?.state === "active") {
            setShared(new Set(parsed.data.data.mappedResources.map(resource => resource.resourceId)));
          }
        }).catch(() => undefined);
    }
    return () => abort.abort();
  }, [attempt, projectId, taskId]);

  function selectFile(file: File) {
    setError("");
    if (file.size > 10 * 1024 * 1024) {
      setError("This file is too large. Upload files up to 10MB.");
      return;
    }
    setDraft({ kind: "file", type: "file", title: file.name, file, notes: "" });
  }

  function openLink(url = "") {
    setError("");
    setDraft({ kind: "link", type: "link", title: "", url });
  }

  function sync(updated: TaskResource[]) {
    setItems(updated);
    onResourcesChanged?.(updated);
  }

  async function save() {
    if (!draft || pending || (!projectId && !taskId)) return;
    setError("");
    setPending(true);
    try {
      let resource: TaskResource;
      if (draft.kind === "link") {
        const raw = draft.url.trim();
        const url = new URL(/^(?:https?:\/\/|mailto:)/i.test(raw) ? raw : "https://" + raw);
        if (!["http:", "https:", "mailto:"].includes(url.protocol)) throw new Error("Enter a valid link.");
        resource = await createLinkResource({ ...target, resource_type: draft.type, title: draft.title.trim(), url: url.href });
      } else if (draft.kind === "note") {
        resource = draft.id ? await updateTaskResource({ resource_id: draft.id, title: draft.title.trim(), notes: draft.notes.trim() }) :
          await createNoteResource({ ...target, title: draft.title.trim(), notes: draft.notes.trim() });
      } else {
        resource = await uploadAndCreateFileResource({ ...target, file: draft.file, resource_type: draft.type,
          title: draft.title.trim() || draft.file.name, notes: draft.notes.trim() });
      }
      sync(items.some(item => item.id === resource.id) ? items.map(item => item.id === resource.id ? resource : item) : [...items, resource]);
      setDraft(null);
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  async function remove() {
    if (!removing || pending) return;
    setPending(true);
    setError("");
    try {
      await deleteTaskResource(removing.id);
      sync(items.filter(item => item.id !== removing.id));
      setRemoving(null);
    } catch (cause) { setError(errorText(cause)); }
    finally { setPending(false); }
  }

  function cancelDelete() { if (!pending) { setRemoving(null); setError(""); } }

  return <>
    <Dialog open onClose={() => { if (!pending && !removing) onClose(); }} title="Files & links" className="tt-files-dialog">
      <div className="tt-round-b-stack">
        <div className="tt-request-drop" data-dragging={dragging} tabIndex={0}
          aria-label="Drop a file or link"
          onDragOver={event => { event.preventDefault(); if (!pending) setDragging(true); }}
          onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
          }}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            if (pending) return;
            const file = event.dataTransfer.files[0];
            if (file) selectFile(file);
            else {
              const url = event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find(line => !line.startsWith("#")) ||
                event.dataTransfer.getData("text/plain");
              if (url?.trim()) openLink(url.trim());
            }
          }}
          onPaste={event => {
            if (pending || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
            const file = event.clipboardData.files[0];
            const url = event.clipboardData.getData("text/plain").trim();
            if (file) { event.preventDefault(); selectFile(file); }
            else if (/^(?:https?:\/\/|mailto:)/i.test(url)) { event.preventDefault(); openLink(url); }
          }}>
          <strong>Drop or paste a file or link</strong>
          <div className="tt-round-b-actions">
            <Button variant="secondary" disabled={pending} onClick={() => fileInput.current?.click()}>Browse</Button>
            <Button variant="text" disabled={pending} onClick={() => openLink()}>+ Link</Button>
            <Button variant="text" disabled={pending} onClick={() => { setError(""); setDraft({ kind: "note", title: "", notes: "" }); }}>+ Note</Button>
            <input type="file" ref={fileInput} hidden onChange={event => {
              const file = event.target.files?.[0];
              if (file) selectFile(file);
              event.target.value = "";
            }} />
          </div>
        </div>
        {draft && <form className="tt-round-b-stack" onSubmit={event => { event.preventDefault(); void save(); }}>
          <Input label="Title" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
          {draft.kind === "link" ? <Input label="Link" value={draft.url} required
            onChange={event => setDraft({ ...draft, url: event.target.value })} /> :
            <Textarea label="Notes" value={draft.notes} rows={3} required={draft.kind === "note"}
              onChange={event => setDraft({ ...draft, notes: event.target.value })} />}
          {draft.kind !== "note" && <Select label="Type" value={draft.type} onChange={event => {
            const next = types[draft.kind].find(value => value === event.target.value);
            if (next) setDraft({ ...draft, type: next });
          }}>
            {types[draft.kind].map(type => <option key={type} value={type}>{getResourceTypeLabel(type)}</option>)}
          </Select>}
          <div className="tt-round-b-actions">
            <Button type="submit" loading={pending}>Save {draft.kind}</Button>
            <Button variant="text" disabled={pending} onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
          </div>
        </form>}
        {error && !removing && <p role="alert" className="tt-round-b-error">{error}</p>}
        <div className="tt-round-b-actions"><h3 className="tt-heading">Resources</h3>
          <Button variant="text" size="sm" disabled={pending || loading}
            onClick={() => { setError(""); setLoading(true); setAttempt(value => value + 1); }}>Refresh</Button></div>
        {loading ? <p role="status">Loading resources…</p> : items.length ?
          <ul className="tt-files-list">{items.map(resource => <ResourceRow key={resource.id} resource={resource}
            shared={shared.has(resource.id)} onRemove={() => { setError(""); setRemoving(resource); }}
            onEdit={() => setDraft({ kind: "note", id: resource.id, title: resource.title ?? "", notes: resource.notes ?? "" })} />)}</ul> :
          <EmptyState title="No resources yet" description="Add a file, link, or note to this project." />}
      </div>
    </Dialog>
    <Dialog open={Boolean(removing)} onClose={cancelDelete} title="Delete resource?">
      <div className="tt-round-b-stack">
        <p dir="auto">{removing?.title || removing?.file_name || removing?.url}</p>
        {error && <p className="tt-round-b-error" role="alert">{error}</p>}
        <div className="tt-round-b-actions">
          <Button variant="danger" loading={pending} onClick={() => void remove()}>Delete resource</Button>
          <Button variant="secondary" disabled={pending} onClick={cancelDelete}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  </>;
}

function ResourceRow({ resource, shared, onRemove, onEdit }: {
  resource: TaskResource; shared: boolean; onRemove: () => void; onEdit: () => void;
}) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const title = resource.title || resource.file_name || resource.url || getResourceTypeLabel(resource.resource_type);
  const isFile = isFileResource(resource);
  const isNote = isNoteResource(resource);
  const url = isLinkResource(resource) ? resource.url : null;
  async function openFile(download = false) {
    setOpening(true);
    setError("");
    try {
      const fileUrl = await getTaskResourceFileUrl(resource.id, { download });
      window.open(fileUrl, "_blank", "noopener,noreferrer");
    } catch (cause) { setError(errorText(cause)); }
    finally { setOpening(false); }
  }
  return <li className={"tt-files-row" + (isFile || isNote || url ? " tt-interactive-surface" : "")}>
    <span aria-hidden="true">{getResourceIcon(resource.resource_type)}</span>
    <div><strong dir="auto">{title}</strong>
      <p>{getResourceTypeLabel(resource.resource_type)} {formatResourceFileSize(resource.size_bytes)}</p>
      {shared && <span className="tt-update-tag">Shared with client</span>}
      {resource.notes && <p dir="auto">{resource.notes}</p>}
      {error && <p className="tt-round-b-error" role="alert">{error}</p>}
    </div>
    {url && <a className="tt-button tt-focus tt-surface-target" data-size="sm" data-variant="secondary"
      href={url} target="_blank" rel="noreferrer">Open</a>}
    {isFile && <Button className="tt-surface-target" size="sm" variant="secondary" loading={opening}
      onClick={() => void openFile()}>Open file</Button>}
    {isNote && <Button className="tt-surface-target" size="sm" variant="secondary" onClick={onEdit}>Open note</Button>}
    <details className="tt-surface-control tt-files-menu">
      <summary className="tt-button tt-focus" data-size="sm" aria-label={"More actions for " + title}>⋯</summary>
      <div className="tt-round-b-actions">
        {isFile && <Button variant="text" disabled={opening} size="sm" onClick={() => void openFile(true)}>Download</Button>}
        <Button variant="danger" size="sm" onClick={onRemove}>Delete</Button>
      </div>
    </details>
  </li>;
}
