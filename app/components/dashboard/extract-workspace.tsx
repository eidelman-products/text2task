"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { buildPreviewProjectGroups, type PreviewProjectGroup, type PreviewProjectPriority } from "./editable-preview-list";
import DuplicateProjectModal from "./duplicate-project-modal";
import { getAiQuotaNotice, type AiQuotaNotice } from "@/lib/ai/usage-summary";
import { useAiUsageSummary } from "@/lib/ai/use-ai-usage-summary";
import { EXTRACTION_STREAM, readExtractionResponse, type ExtractionStep } from "@/lib/extraction/extraction-progress";
import { Button, Card, EmptyState } from "@/app/components/ui/primitives";
import { RequestComposer } from "./extract/request-composer";
import { RequestQuotaDialog } from "./extract/request-quota-dialog";
import { RequestReviewCard, type ReviewProjectEdits } from "./extract/request-review-card";
import { RequestReviewSource, useReviewLinks } from "./extract/request-review-source";
import { findReviewClient, getReviewClients, getReviewEvidence, getSourceMarks } from "./extract/review-evidence";
import "./extract/round-b.css";
import "./extract/request-review.css";

import { formatDeadline } from "@/lib/tasks/format-deadline";
import { parseDeadline } from "@/lib/tasks/parse-deadline";
import { parseDateOnly, parseStoredDeadline } from "@/lib/tasks/date-only";
import type { ExtractedPreview } from "@/lib/preview/hybrid-preview";
import {
  TextExtractedProjectMetadataSchema,
  type TextExtractedProjectMetadata,
} from "@/lib/extraction/schemas";
import type { DuplicateProjectMatch } from "@/lib/tasks/project-duplicate-detection";
import { classifySaveProjectBatchResponse } from "./save-project-batch-result";
import type { TaskRow } from "./tasks-view";
import type { ProjectEntity } from "./tasks/task-types";

export type PreviewItem = ExtractedPreview & {
  contact_name?: string;
  contactName?: string;
  contact_person?: string;
  contactPerson?: string;
  client_phone?: string;
  client_email?: string;
  client_notes?: string;
  raw_input?: string;
};

type PreviewFieldName = keyof Omit<PreviewItem, "previewId">;

type ExtractWorkspaceProps = {
  plan: "free" | "pro";
  existingTasks: TaskRow[];
  fetchTasksFromServer: () => Promise<TaskRow[]>;
  onTasksSaved: (rows: TaskRow[]) => void;
  onGoToTasks: () => void;
};

type SelectedImageItem = {
  file: File;
  previewUrl: string;
};

const PROJECT_IMPORT_MODE_TEXT_EXTRACTION_PROJECT_METADATA =
  "text_extraction_project_metadata";

type ProjectImportMode =
  typeof PROJECT_IMPORT_MODE_TEXT_EXTRACTION_PROJECT_METADATA;

type DuplicateSaveState = {
  duplicate: DuplicateProjectMatch;
  projectGroups: PreviewProjectGroup[];
  duplicateGroupIndex: number;
  overrideGroupIndexes: number[];
  importMode: ProjectImportMode | null;
};

type SaveProjectBatchResult =
  | { status: "saved"; savedRows: TaskRow[] }
  | { status: "duplicate"; duplicate: DuplicateProjectMatch; groupIndex: number };

function normalizePriority(value: unknown): "Low" | "Medium" | "High" {
  const clean = String(value || "").trim().toLowerCase();

  if (clean === "high") return "High";
  if (clean === "low") return "Low";
  return "Medium";
}

function getProjectPriorityIntent(
  group: PreviewProjectGroup,
  usesProjectMetadata: boolean
): "neutral" | "ai" | "user" | null {
  if (!usesProjectMetadata) {
    return null;
  }

  if (group.prioritySource === "ai" || group.prioritySource === "user") {
    return group.prioritySource;
  }

  if (group.prioritySource === "storage_default") {
    return "neutral";
  }

  return "neutral";
}

function normalizeOptionalText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asJsonRecordOf(value: unknown): Record<string, unknown> {
  return isJsonRecord(value) ? value : {};
}

function pickString(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate) return candidate;
  }
  return "";
}

function pickStringOrNull(...candidates: unknown[]): string | null {
  return pickString(...candidates) || null;
}

/** Preserves an empty-string value rather than treating it as absent. */
function firstTypedString<T>(candidates: unknown[], fallback: T): string | T {
  for (const candidate of candidates) {
    if (typeof candidate === "string") return candidate;
  }
  return fallback;
}

/** Nullish-coalescing pick: only null/undefined fall through, "" is kept. */
function firstDefinedString(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    return typeof candidate === "string" ? candidate : null;
  }
  return null;
}

export function getExtractResponseTasks(data: unknown) {
  return isJsonRecord(data) && Array.isArray(data.tasks) ? data.tasks : [];
}

export function getExtractResponseProjectMetadata(
  data: unknown
): TextExtractedProjectMetadata | null {
  if (
    !isJsonRecord(data) ||
    data.project === undefined ||
    data.project === null
  ) {
    return null;
  }

  const parsedProject = TextExtractedProjectMetadataSchema.safeParse(
    data.project
  );

  return parsedProject.success ? parsedProject.data : null;
}

function getPreviewContactName(preview: PreviewItem) {
  return normalizeOptionalText(
    preview.contact_name ||
      preview.contactName ||
      preview.contact_person ||
      preview.contactPerson
  );
}

function isGenericContactValue(value: unknown) {
  const normalized = normalizeOptionalText(value).toLowerCase();

  return (
    !normalized ||
    normalized === "contact" ||
    normalized === "client" ||
    normalized === "name" ||
    normalized === "unknown" ||
    normalized === "n/a" ||
    normalized === "na" ||
    normalized === "-" ||
    normalized === "none"
  );
}

export function getNormalizedExtractedContactName(task: unknown) {
  const record = asJsonRecordOf(task);
  const rawContact =
    record.contact_name ||
    record.contactName ||
    record.contact_person ||
    record.contactPerson ||
    "";
  const clientName = normalizeOptionalText(record.client_name);

  if (isGenericContactValue(rawContact)) {
    return clientName || "";
  }

  return normalizeOptionalText(rawContact);
}

function buildSaveDeadlineValue(preview: PreviewItem) {
  if (preview.deadline_original_text?.trim()) {
    return preview.deadline_original_text.trim();
  }

  return preview.deadline.trim();
}

/*
  Per-subtask deadline_text sent to /api/projects/import. import-persistence.
  server.ts (not owned by this integration) always re-derives each
  *subtask's* own persisted deadline_date by re-parsing this deadline_text
  server-side -- it never trusts a client-supplied per-subtask deadline_date
  the way it does for the project-level payload (see buildProjectPayload's
  `deadline_date: buildSaveDeadlineDate(group.deadlineDate)`, which the
  import RPC/route does respect).

  A DeadlineField picker commit intentionally leaves deadline_original_text/
  deadline (AI provenance) untouched on every item in the group -- only
  deadline_date is updated (see updatePreviewItem's generic field-name
  fallback for "deadline_date"). Without this helper, a subtask's saved
  deadline would silently diverge from the date the user just picked: it
  would stay pinned to whatever free-text was extracted (e.g. "next Friday"),
  re-parsed server-side at save time rather than reflecting the picked date.

  `""` is the explicit-clear sentinel a picker "Clear" commit writes to
  every item's deadline_date (see the same fallback branch) -- distinct from
  `null`/`undefined`, which means "no date was ever resolved for this item."
  Preferring the canonical deadline_date whenever it is set to a real value,
  and short-circuiting to an empty deadline_text when it was explicitly
  cleared, keeps every subtask's saved deadline consistent with what the
  picker shows, without touching the provenance fields themselves.
*/
export function buildSaveSubtaskDeadlineText(
  preview: PreviewItem,
  group: PreviewProjectGroup,
  usesProjectMetadata: boolean
) {
  if (preview.deadline_date === "") {
    return "";
  }

  const canonicalDeadlineDate = parseDateOnly(preview.deadline_date ?? null);

  if (canonicalDeadlineDate) {
    return canonicalDeadlineDate;
  }

  return (
    buildSaveDeadlineValue(preview) ||
    (usesProjectMetadata ? "" : group.deadline || "")
  );
}

function formatDateOnly(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export function buildSaveDeadlineDate(deadlineDate?: string | null) {
  const raw = deadlineDate?.trim();

  if (!raw) {
    return null;
  }

  const dateOnlyMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);

    if (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    ) {
      return raw;
    }

    return null;
  }

  const parsed = new Date(raw);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return formatDateOnly(parsed);
}

function getGroupRawInput(group: PreviewProjectGroup) {
  return (
    group.items
      .map((item) => item.preview.raw_input?.trim())
      .find(Boolean) || ""
  );
}

function getGroupContactName(group: PreviewProjectGroup) {
  return group.contactName || "";
}

function getGroupClientNotes(group: PreviewProjectGroup) {
  return group.client_notes || "";
}

function getGroupClientPhone(group: PreviewProjectGroup) {
  return group.client_phone || "";
}

function getGroupClientEmail(group: PreviewProjectGroup) {
  return group.client_email || "";
}

function getProjectStatusFromGroup(group: PreviewProjectGroup) {
  const statuses = group.items.map((item) =>
    String(item.preview.status || "").trim().toLowerCase()
  );

  if (statuses.every((status) => status === "done")) {
    return "Done";
  }

  if (
    statuses.some(
      (status) =>
        status === "in progress" ||
        status === "in-progress" ||
        status === "working"
    )
  ) {
    return "In Progress";
  }

  return "New";
}

export function mapSavedProject(saved: unknown) {
  const savedRecord = asJsonRecordOf(saved);
  const rawProjectValue = savedRecord.project ?? savedRecord.projects ?? null;

  if (!isJsonRecord(rawProjectValue)) {
    return null;
  }

  const project = rawProjectValue;

  return {
    id: pickString(project.id, savedRecord.project_id),
    client_id: pickStringOrNull(project.client_id),
    client_name: pickStringOrNull(project.client_name),
    contact_name: pickStringOrNull(project.contact_name),
    title: pickStringOrNull(project.title),
    summary: pickStringOrNull(project.summary),
    amount:
      project.amount !== null && project.amount !== undefined
        ? String(project.amount)
        : null,
    amount_value:
      typeof project.amount_value === "number" ? project.amount_value : null,
    currency_code: pickStringOrNull(project.currency_code),
    deadline_text: pickStringOrNull(project.deadline_text),
    deadline_date: pickStringOrNull(project.deadline_date),
    priority: pickStringOrNull(project.priority),
    priority_source: pickStringOrNull(project.priority_source) as
      | ProjectEntity["priority_source"]
      | null,
    status: pickStringOrNull(project.status),
    source: pickStringOrNull(project.source),
    raw_input: pickStringOrNull(project.raw_input),
    created_at: pickStringOrNull(project.created_at),
    updated_at: pickStringOrNull(project.updated_at),
    completed_at: pickStringOrNull(project.completed_at),
    is_archived:
      typeof project.is_archived === "boolean" ? project.is_archived : null,
    archived_at: pickStringOrNull(project.archived_at),
    deleted_at: pickStringOrNull(project.deleted_at),
  };
}

export function mapSavedTaskToRow(saved: unknown): TaskRow {
  const record = asJsonRecordOf(saved);
  const client = asJsonRecordOf(record.client);
  const hasClient = isJsonRecord(record.client);

  const rawDeadlineText = firstTypedString([record.deadline_text], "");
  const rawDeadlineDate = firstTypedString([record.deadline_date], null);

  const displayDeadline =
    formatDeadline(rawDeadlineText, rawDeadlineDate) ||
    rawDeadlineText ||
    (rawDeadlineDate ? formatDeadline(rawDeadlineDate) : "") ||
    "";

  const project = mapSavedProject(saved);

  return {
    id: typeof record.id === "number" ? record.id : Number(record.id),
    client: hasClient
      ? {
          id: pickString(client.id),
          name: pickString(client.name),
          contact_name: firstDefinedString(client.contact_name),
          phone: firstDefinedString(client.phone),
          email: firstDefinedString(client.email),
          notes: firstDefinedString(client.notes),
        }
      : null,
    project,
    task: pickString(record.task_title),
    amount:
      record.amount !== null && record.amount !== undefined
        ? String(record.amount)
        : "",
    deadline: displayDeadline,
    deadline_date: rawDeadlineDate,
    deadline_original_text: rawDeadlineText || null,
    priority: pickString(record.priority) || "Medium",
    status: pickString(record.status) || "New",
    source: pickString(record.source) || "Project extraction",
    raw_input: pickString(record.raw_input),
    created_at: pickStringOrNull(record.created_at),
    updated_at: pickStringOrNull(record.updated_at),
    is_archived: Boolean(record.is_archived),
    completed_at: pickStringOrNull(record.completed_at),
    archived_at: pickStringOrNull(record.archived_at),
    deleted_at: pickStringOrNull(record.deleted_at),
    project_id: pickStringOrNull(record.project_id) || project?.id || null,
    subtask_order:
      typeof record.subtask_order === "number" ? record.subtask_order : null,
    contact_name: firstDefinedString(record.contact_name, client.contact_name),
    client_phone: firstDefinedString(client.phone),
    client_email: firstDefinedString(client.email),
    client_notes: firstDefinedString(client.notes),
  };
}

export default function ExtractWorkspace({
  plan,
  existingTasks,
  onTasksSaved,
  onGoToTasks,
}: ExtractWorkspaceProps) {
  const [inputText, setInputText] = useState("");
  const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
  const [previewProjectMetadata, setPreviewProjectMetadata] =
    useState<TextExtractedProjectMetadata | null>(null);
  const [projectPriorityOverride, setProjectPriorityOverride] =
    useState<PreviewProjectPriority | null>(null);
  const [omitted, setOmitted] = useState<ReadonlySet<string>>(new Set());
  const [projectEdits, setProjectEdits] = useState<Record<string, ReviewProjectEdits>>({});
  const [reviewSource, setReviewSource] = useState<{
    text: string;
    imageName?: string;
    items: PreviewItem[];
  } | null>(null);
  const connectReviewField = useReviewLinks();

  const [hasTriedExtract, setHasTriedExtract] = useState(false);
  const [step, setStep] = useState<ExtractionStep | null>(null);
  const extraction = useRef<AbortController | null>(null);
  useEffect(() => () => { extraction.current?.abort(); extraction.current = null; }, []);
  const [quotaNotice, setQuotaNotice] = useState<AiQuotaNotice | null>(null);
  const { summary, refresh, hasLoaded } = useAiUsageSummary();

  const [selectedImage, setSelectedImage] = useState<SelectedImageItem | null>(
    null
  );

  const selectedImagePreviewUrl = selectedImage?.previewUrl ?? null;

  useEffect(() => {
    if (!selectedImagePreviewUrl) {
      return;
    }

    return () => {
      URL.revokeObjectURL(selectedImagePreviewUrl);
    };
  }, [selectedImagePreviewUrl]);

  const [duplicateSaveState, setDuplicateSaveState] =
    useState<DuplicateSaveState | null>(null);
  const [isSavingDuplicateAnyway, setIsSavingDuplicateAnyway] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const previewIdRef = useRef(0);
  const saveSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const importAttemptIdRef = useRef<string | null>(null);

  const knownClients = useMemo(() => getReviewClients(existingTasks), [existingTasks]);
  const sourceGroups = useMemo(() => reviewSource
    ? buildPreviewProjectGroups(reviewSource.items, previewProjectMetadata).map((group) => ({
      group, evidence: getReviewEvidence(group, reviewSource.text, previewProjectMetadata),
    })) : [], [reviewSource, previewProjectMetadata]);
  const marks = useMemo(() => getSourceMarks(reviewSource?.text ?? "", sourceGroups), [reviewSource, sourceGroups]);
  const sourceById = new Map(sourceGroups.map((entry) => [entry.group.items[0].preview.previewId, entry]));
  const reviewEdits = Object.fromEntries(sourceGroups.map(({ group, evidence }) => {
    const id = group.items[0].preview.previewId;
    return [id, {
      ...(evidence.projectDeadline?.choices ? { deadline: "", deadlineDate: "" } : {}),
      ...(evidence.budget ? { amount: "" } : {}),
      ...projectEdits[id],
    }];
  }));
  const reviewGroups = prepareRequestGroups(
    buildPreviewProjectGroups(previewItems, previewProjectMetadata, projectPriorityOverride), existingTasks, reviewEdits,
  );
  const groupsToSave = omitRequestTasks(reviewGroups, omitted);
  const selectedTaskCount = groupsToSave.reduce((count, group) => count + group.items.length, 0);
  const hasPreview = reviewGroups.length > 0;
  const validProjects = groupsToSave.every((group) => {
    const id = group.items[0].preview.previewId;
    // An omitted first task still identifies the same project draft.
    const draft = reviewGroups.find((entry) => entry.key === group.key);
    const edit = projectEdits[draft?.items[0].preview.previewId ?? id];
    const match = findReviewClient(knownClients, group.clientName);
    return group.projectTitle.trim() && group.clientName.trim() &&
      !(match && edit?.newClient) &&
      group.items.every(({ preview }) => preview.task.trim());
  });
  const usesDefaults = sourceGroups.some(({ group, evidence }) => {
    const id = group.items[0].preview.previewId;
    const draft = reviewGroups.find((entry) => entry.items[0].preview.previewId === id);
    if (!draft || !draft.items.some(({ preview }) => !omitted.has(preview.previewId))) return false;
    const edit = projectEdits[id];
    const match = findReviewClient(knownClients, draft.clientName);
    return Boolean(
      (match && !edit?.newClient && edit?.confirmedClient !== match.name) ||
      (evidence.projectDeadline?.choices && !draft.deadlineDate) ||
      (evidence.budget && !draft.amount) ||
      draft.items.some(({ preview }) => !omitted.has(preview.previewId) &&
        evidence.taskDeadlines[preview.previewId]?.choices && !preview.deadline_date)
    );
  });

  function createPreviewId() {
    previewIdRef.current += 1;
    return `preview-${previewIdRef.current}`;
  }

  function clearSelectedImage() {
    setSelectedImage(null);
  }

  function resetPreviewState() {
    importAttemptIdRef.current = null;
    setPreviewItems([]);
    setPreviewProjectMetadata(null);
    setProjectPriorityOverride(null);
    setOmitted(new Set());
    setProjectEdits({});
    setReviewSource(null);
    setHasTriedExtract(false);
    setInputText("");
    clearSelectedImage();
  }

  function getOrCreateImportAttemptId() {
    if (!importAttemptIdRef.current) {
      importAttemptIdRef.current = globalThis.crypto.randomUUID();
    }

    return importAttemptIdRef.current;
  }

  function mapTaskToPreview(task: unknown, source: string, fallbackRawInput: string): PreviewItem {
    const record = asJsonRecordOf(task);
    const originalDeadlineText = pickString(record.deadline_text);
    const parsedDeadline = parseDeadline(originalDeadlineText);
    const deadlineDate = parseStoredDeadline(record.deadline_date) ?? parsedDeadline.deadlineDate;
    const contactName = getNormalizedExtractedContactName(task);

    const displayDeadline =
      formatDeadline(originalDeadlineText, deadlineDate) ||
      originalDeadlineText;

    return {
      previewId: createPreviewId(),
      client: pickString(record.client_name),
      contact_name: contactName,
      contactName,
      contact_person: contactName,
      contactPerson: contactName,
      client_phone: pickString(record.client_phone, record.phone),
      client_email: pickString(record.client_email, record.email),
      client_notes: pickString(record.client_notes, record.notes),
      task: pickString(record.task_title),
      amount: pickString(record.amount),
      deadline: displayDeadline,
      deadline_date: deadlineDate,
      deadline_original_text: originalDeadlineText || null,
      priority: normalizePriority(record.priority),
      status: "Not Started",
      source,
      raw_input: pickString(record.raw_input) || fallbackRawInput,
    };
  }

  function handleImageSelected(file: File) {
    const previewUrl = URL.createObjectURL(file);

    setSelectedImage({
      file,
      previewUrl,
    });

  }

  function handleExtractError(data: unknown, fallbackMessage: string) {
    const record = asJsonRecordOf(data);

    const notice = getAiQuotaNotice(record);
    if (notice) {
      setQuotaNotice(notice);
      return true;
    }

    throw new Error(pickString(record.message, record.error) || fallbackMessage);
  }

  async function analyzeRequest() {
    const text = inputText.trim();
    if ((!text && !selectedImage) || extraction.current) return;
    if (summary?.actionsLeft === 0) {
      setQuotaNotice({ message: "Add AI actions to analyze this request.", canBuyCredits: true, canUpgrade: plan === "free" });
      return;
    }

    const controller = new AbortController();
    extraction.current = controller;
    setStep("reading");
    setHasTriedExtract(false);
    importAttemptIdRef.current = null;

    const headers = new Headers({ Accept: EXTRACTION_STREAM, "Idempotency-Key": globalThis.crypto.randomUUID() });
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const image = selectedImage?.file;
    let body: FormData | string;
    if (image) {
      body = new FormData();
      body.append("image", image);
      body.append("timeZone", timeZone);
    } else {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify({ input: text, timeZone });
    }

    try {
      const response = await fetch(image ? "/api/extract-image" : "/api/extract", {
        method: "POST", headers, body, signal: controller.signal,
      });
      const result = await readExtractionResponse(response, (next) => {
        if (!controller.signal.aborted) setStep(next);
      });
      controller.signal.throwIfAborted();
      if (!result.ok && handleExtractError(result.data, "Analysis failed")) return;

      const source = image ? "Image extraction" : "AI extraction";
      const sourceText = image ? pickString(asJsonRecordOf(result.data).raw_input) : text;
      const rawInput = sourceText || "Extracted from uploaded image";
      const metadata = getExtractResponseProjectMetadata(result.data);
      const items = getExtractResponseTasks(result.data).map(task => mapTaskToPreview(task, source, rawInput));
      const maskedItems = new Map<string, PreviewItem>();
      for (const group of buildPreviewProjectGroups(items, metadata)) {
        const evidence = getReviewEvidence(group, sourceText, metadata);
        for (const { preview } of group.items) {
          const unresolvedDate = evidence.taskDeadlines[preview.previewId]?.choices;
          const repeatedBudget = evidence.budget && preview.amount === group.amount;
          if (unresolvedDate || repeatedBudget) maskedItems.set(preview.previewId, {
            ...preview,
            ...(unresolvedDate ? { deadline_date: "" } : {}),
            ...(repeatedBudget ? { amount: "" } : {}),
          });
        }
      }
      setHasTriedExtract(true);
      setPreviewItems(items.map((item) => maskedItems.get(item.previewId) ?? item));
      setPreviewProjectMetadata(metadata);
      setReviewSource({ text: image && sourceText === "Extracted from uploaded image" ? "" : sourceText,
        imageName: image?.name, items });
    } catch (error) {
      if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : "Analysis failed");
    } finally {
      if (extraction.current === controller) {
        extraction.current = null;
        setStep(null);
        void refresh();
      }
    }
  }

  function updatePreviewItem(
    index: number,
    field: PreviewFieldName,
    value: string
  ) {
    setPreviewItems((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;

        if (field === "deadline") {
          const trimmed = value.trim();
          const parsed = parseDeadline(trimmed);
          const displayDeadline =
            formatDeadline(trimmed, parsed.deadlineDate) || trimmed;

          return {
            ...item,
            deadline_original_text: trimmed || null,
            deadline_date: parsed.deadlineDate,
            deadline: displayDeadline,
          };
        }

        if (
          field === "contact_name" ||
          field === "contactName" ||
          field === "contact_person" ||
          field === "contactPerson"
        ) {
          return {
            ...item,
            contact_name: value,
            contactName: value,
            contact_person: value,
            contactPerson: value,
          };
        }

        return { ...item, [field]: value };
      })
    );

  }

  function toggleTask(id: string) {
    setOmitted((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function applyDeadlineToTasks(group: PreviewProjectGroup, date: string) {
    const selected = new Set(group.items.map(({ preview }) => preview.previewId).filter((id) => !omitted.has(id)));
    setPreviewItems((current) => current.map((item) =>
      selected.has(item.previewId) ? { ...item, deadline_date: date } : item));
  }

  function updateProjectPriorityOverride(priority: PreviewProjectPriority) {
    setProjectPriorityOverride(priority);
  }

  function buildProjectPayload(
    group: PreviewProjectGroup,
    importMode: ProjectImportMode | null = null
  ) {
    const usesProjectMetadata =
      importMode === PROJECT_IMPORT_MODE_TEXT_EXTRACTION_PROJECT_METADATA;
    const rawInput = getGroupRawInput(group);
    const contactName = getGroupContactName(group);
    const projectPriorityIntent = getProjectPriorityIntent(
      group,
      usesProjectMetadata
    );
    const deadlineExplicitlyCleared = group.deadlineDate === "";

    return {
      create_project: true,
      project: {
        client_name: group.clientName,
        contact_name: contactName,
        contactName,
        contact_person: contactName,
        contactPerson: contactName,
        client_phone: getGroupClientPhone(group),
        client_email: getGroupClientEmail(group),
        client_notes: getGroupClientNotes(group),
        project_title: group.projectTitle || "Client project",
        summary: group.projectSummary || "",
        amount: group.amount || "",
        deadline_text: deadlineExplicitlyCleared ? "" : group.deadline || "",
        deadline_date: buildSaveDeadlineDate(group.deadlineDate),
        priority: usesProjectMetadata
          ? group.priority || ""
          : group.priority || "Medium",
        ...(projectPriorityIntent === null
          ? {}
          : { project_priority_intent: projectPriorityIntent }),
        status: getProjectStatusFromGroup(group),
        source: group.source || "Project extraction",
        raw_input:
          rawInput ||
          (group.source === "Image extraction"
            ? "Extracted from uploaded image"
            : inputText),
        subtasks: group.items.map((item, index) => {
          const preview = item.preview;
          const subtaskContactName =
            getPreviewContactName(preview) || contactName;

          return {
            task_title: preview.task,
            contact_name: subtaskContactName,
            contactName: subtaskContactName,
            contact_person: subtaskContactName,
            contactPerson: subtaskContactName,
            amount: usesProjectMetadata
              ? preview.amount || ""
              : preview.amount || group.amount || "",
            deadline_text: buildSaveSubtaskDeadlineText(
              preview,
              group,
              true
            ),
            priority: usesProjectMetadata
              ? preview.priority || "Medium"
              : preview.priority || group.priority || "Medium",
            status: preview.status || "New",
            source: preview.source || group.source || "Project extraction",
            raw_input:
              preview.raw_input ||
              rawInput ||
              (group.source === "Image extraction"
                ? "Extracted from uploaded image"
                : inputText),
            subtask_order: index + 1,
            resources: [],
          };
        }),
      },
    };
  }

  async function saveProjectBatch(
    projectGroups: PreviewProjectGroup[],
    idempotencyKey: string,
    duplicateOverrideGroupIndexes: number[] = [],
    importMode: ProjectImportMode | null = null
  ): Promise<SaveProjectBatchResult> {
    const res = await fetch("/api/projects/import", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        projects: projectGroups.map((group) =>
          buildProjectPayload(group, importMode)
        ),
        duplicateOverrideGroupIndexes,
        idempotencyKey,
        ...(importMode ? { importMode } : {}),
      }),
    });

    const data = await res.json();
    const outcome = classifySaveProjectBatchResponse({
      ok: res.ok,
      status: res.status,
      data,
    });

    // A duplicate result is an expected business outcome (the user is asked
    // to view the existing project or save anyway), never a thrown error --
    // only a genuine "error" outcome (malformed response, unexpected error
    // code, 5xx, etc.) surfaces as a thrown Error for the existing
    // genuine-failure handling in callers.
    if (outcome.status === "error") {
      throw new Error(outcome.message);
    }

    if (outcome.status === "duplicate") {
      return outcome;
    }

    return {
      status: "saved",
      savedRows: outcome.createdTasks.map(mapSavedTaskToRow),
    };
  }

  function finishSuccessfulSaveFlow() {
    setSaveSuccess(true);

    if (saveSuccessTimerRef.current) {
      clearTimeout(saveSuccessTimerRef.current);
    }

    saveSuccessTimerRef.current = setTimeout(() => {
      try {
        onGoToTasks();
        resetPreviewState();
      } catch (error) {
        console.error("Project import navigation error:", error);
        toast.warning(
          "Projects were saved, but Tasks could not open automatically."
        );
      }
    }, 500);
  }

  function synchronizeCommittedImport(savedRows: TaskRow[]) {
    try {
      if (savedRows.length > 0) {
        onTasksSaved(savedRows);
      }

      finishSuccessfulSaveFlow();
    } catch (error) {
      console.error("Project import local synchronization error:", error);
      toast.warning(
        "Projects were saved, but the dashboard could not refresh. Please open Tasks to view them."
      );
    }
  }

  async function savePreviewToTasks() {
    if (isSavingAll || saveSuccess) return;
    if (!selectedTaskCount || !validProjects) {
      toast.error(selectedTaskCount ? "Check the names of the project, client, and selected tasks." : "Select at least one task to save.");
      return;
    }

    const importMode = previewProjectMetadata
      ? PROJECT_IMPORT_MODE_TEXT_EXTRACTION_PROJECT_METADATA
      : null;
    const projectGroups = groupsToSave;

    try {
      setIsSavingAll(true);
      setSaveSuccess(false);
      setDuplicateSaveState(null);

      const importAttemptId = getOrCreateImportAttemptId();
      const result = await saveProjectBatch(
        projectGroups,
        importAttemptId,
        [],
        importMode
      );

      if (result.status === "duplicate") {
        setDuplicateSaveState({
          duplicate: result.duplicate,
          projectGroups,
          duplicateGroupIndex: result.groupIndex,
          overrideGroupIndexes: [],
          importMode,
        });
        return;
      }

      synchronizeCommittedImport(result.savedRows);
    } catch (error) {
      console.error(error);
      toast.error(
        (error instanceof Error && error.message) || "Failed to save project"
      );
    } finally {
      setIsSavingAll(false);
    }
  }

  async function saveDuplicateProjectAnyway() {
    if (!duplicateSaveState || isSavingDuplicateAnyway) return;

    try {
      setIsSavingDuplicateAnyway(true);
      setIsSavingAll(true);
      setSaveSuccess(false);

      const nextOverrideGroupIndexes = Array.from(
        new Set([
          ...duplicateSaveState.overrideGroupIndexes,
          duplicateSaveState.duplicateGroupIndex,
        ])
      );
      const importAttemptId = getOrCreateImportAttemptId();
      const result = await saveProjectBatch(
        duplicateSaveState.projectGroups,
        importAttemptId,
        nextOverrideGroupIndexes,
        duplicateSaveState.importMode
      );

      if (result.status === "duplicate") {
        setDuplicateSaveState((current) =>
          current
            ? {
                ...current,
                duplicate: result.duplicate,
                duplicateGroupIndex: result.groupIndex,
                overrideGroupIndexes: Array.from(
                  new Set([
                    ...current.overrideGroupIndexes,
                    current.duplicateGroupIndex,
                  ])
                ),
              }
            : current
        );
        return;
      }

      setDuplicateSaveState(null);
      synchronizeCommittedImport(result.savedRows);
    } catch (error) {
      console.error(error);
      toast.error(
        (error instanceof Error && error.message) || "Failed to save project"
      );
    } finally {
      setIsSavingDuplicateAnyway(false);
      setIsSavingAll(false);
    }
  }

  function cancelDuplicateSave() {
    if (isSavingDuplicateAnyway) return;
    importAttemptIdRef.current = null;
    setDuplicateSaveState(null);
  }

  function viewExistingDuplicateProject() {
    const existingTaskId = duplicateSaveState?.duplicate?.existing_task_id;

    if (existingTaskId) {
      importAttemptIdRef.current = null;
      const path = `/dashboard?view=tasks&taskId=${encodeURIComponent(
        String(existingTaskId)
      )}`;
      const url =
        typeof window !== "undefined"
          ? new URL(path, window.location.origin).toString()
          : path;

      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }

    importAttemptIdRef.current = null;
    setDuplicateSaveState(null);
    onGoToTasks();
  }

return <>
    <section className={hasPreview ? "tt-round-b tt-review-workspace" : "tt-round-b"} aria-label="New request">
      {!hasPreview && <RequestComposer text={inputText}
        image={selectedImage ? { url: selectedImage.previewUrl, name: selectedImage.file.name } : null}
        plan={plan} summary={summary} loadingBalance={!hasLoaded} step={step}
        onText={setInputText} onImage={handleImageSelected} onRemove={clearSelectedImage}
        onSubmit={() => void analyzeRequest()} onCancel={() => extraction.current?.abort()} />}
      {hasPreview && <>
        <header className="tt-round-b-header"><h1 className="tt-heading">Review before saving</h1></header>
        <div className="tt-review-layout">
          {reviewSource && <RequestReviewSource text={reviewSource.text} imageName={reviewSource.imageName}
            marks={marks} connect={connectReviewField} />}
          <div className="tt-round-b-stack tt-review-result">
            {reviewGroups.map((group) => {
              const draftId = group.items[0].preview.previewId;
              const source = sourceById.get(draftId);
              if (!source) return null;
              const edit = projectEdits[draftId];
              const currentClient = findReviewClient(knownClients, group.clientName);
              const clientMatch = currentClient ?? (edit?.newClient ? findReviewClient(knownClients, source.group.clientName) : undefined);
              return <RequestReviewCard key={draftId} group={group} evidence={source.evidence} connect={connectReviewField}
                clientMatch={clientMatch} confirmedClient={edit?.confirmedClient} newClient={edit?.newClient}
                existingNameTaken={Boolean(currentClient)}
                omitted={omitted} onToggleTask={toggleTask}
                onProject={(edits) => setProjectEdits((current) => ({
                  ...current, [draftId]: { ...current[draftId], ...edits },
                }))}
                onPriority={updateProjectPriorityOverride}
                onTaskTitle={(index, title) => updatePreviewItem(index, "task", title)}
                onTaskDate={(index, date) => updatePreviewItem(index, "deadline_date", date)}
                onApplyToTasks={(date) => applyDeadlineToTasks(group, date)} />;
            })}
          </div>
          <Card className="tt-review-save">
            <Button variant="text" disabled={isSavingAll || isSavingDuplicateAnyway || saveSuccess} onClick={resetPreviewState}>Discard</Button>
            <Button loading={isSavingAll || isSavingDuplicateAnyway} disabled={saveSuccess}
              onClick={() => void savePreviewToTasks()}>{saveSuccess ? "Saved" :
                `Save ${groupsToSave.length > 1 ? "projects" : "project"} · ${selectedTaskCount} ${selectedTaskCount === 1 ? "task" : "tasks"}${usesDefaults ? " · use defaults" : ""}`}</Button>
          </Card>
        </div>
      </>}
      {hasTriedExtract && !step && !hasPreview && <EmptyState title="No clear tasks detected"
        description="Try a message that includes the work the client wants done." />}
    </section>
    <DuplicateProjectModal isOpen={Boolean(duplicateSaveState)} duplicate={duplicateSaveState?.duplicate || null}
      isSavingAnyway={isSavingDuplicateAnyway} onCancel={cancelDuplicateSave}
      onViewExisting={viewExistingDuplicateProject} onSaveAnyway={saveDuplicateProjectAnyway} />
    <RequestQuotaDialog notice={quotaNotice} complimentary={summary?.source === "complimentary"} onClose={() => setQuotaNotice(null)} />
  </>;
}

export function prepareRequestGroups(groups: PreviewProjectGroup[], existingTasks: TaskRow[], edits: Record<string, ReviewProjectEdits>) {
  const projectNames = new Set(existingTasks.map((task) => task.project?.title?.trim().toLowerCase()).filter(Boolean));
  return groups.map((group) => {
    const edit = edits[group.items[0].preview.previewId];
    const draft = { ...group, ...edit };
    if (edit?.projectTitle !== undefined) {
      projectNames.add(draft.projectTitle.trim().toLowerCase());
      return draft;
    }
    const title = draft.projectTitle || "Client project";
    const base = draft.clientName && draft.clientName !== "Unassigned" && !title.toLowerCase().includes(draft.clientName.toLowerCase())
      ? draft.clientName + " · " + title
      : title;
    let unique = base;
    for (let number = 2; projectNames.has(unique.toLowerCase()); number += 1) unique = base + " (" + number + ")";
    projectNames.add(unique.toLowerCase());
    return { ...draft, projectTitle: unique };
  });
}

export function omitRequestTasks(groups: PreviewProjectGroup[], omitted: ReadonlySet<string>) {
  return groups.flatMap((group) => {
    const items = group.items.filter(({ preview }) => !omitted.has(preview.previewId));
    return items.length ? [{ ...group, items }] : [];
  });
}
