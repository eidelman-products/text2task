import { publicApiError } from "@/lib/http/public-api-error.server";
import { retryResourceMutation } from "@/lib/resources/retry-resource-mutation.server";
import { detectResourceUploadMime } from "@/lib/resources/upload-mime.server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const STORAGE_BUCKET = "task-resources";

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

const EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jpe", "jfif"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt", "text", "log"],
  "text/csv": ["csv"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
};

const RESOURCE_TYPE_BY_MIME: Record<string, string> = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/jpg": "image",
  "image/webp": "image",
  "image/gif": "image",
  "application/pdf": "document",
  "text/plain": "document",
  "text/csv": "document",
  "application/msword": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "document",
  "application/vnd.ms-excel": "document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    "document",
};

const ResourceTypeSchema = z.enum([
  "link",
  "image",
  "logo",
  "banner",
  "document",
  "brief",
  "reference",
  "file",
  "note",
  "website",
]);

const UploadMetadataSchema = z.object({
  project_id: z.string().uuid().nullable(),
  task_id: z.number().int().positive().safe().nullable(),
  resource_type: ResourceTypeSchema.nullable(),
  title: z.string().trim().max(160).nullable(),
  notes: z.string().trim().max(1000).nullable(),
});

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

function normalizeOptionalText(value: FormDataEntryValue | null) {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  return trimmed || null;
}

function sanitizeFileName(fileName: string) {
  const cleanName = fileName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

  return cleanName || "resource-file";
}

function getFileExtension(fileName: string) {
  const cleanName = sanitizeFileName(fileName);
  const parts = cleanName.split(".");

  if (parts.length < 2) return "";

  return parts.pop() || "";
}

function createSafeStoragePath({
  userId,
  projectId,
  taskId,
  fileName,
}: {
  userId: string;
  projectId: string | null;
  taskId: string | null;
  fileName: string;
}) {
  const safeFileName = sanitizeFileName(fileName);
  const extension = getFileExtension(safeFileName);
  const randomId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const finalFileName = extension
    ? `${randomId}.${extension}`
    : `${randomId}-${safeFileName}`;
  const projectSegment = projectId || "no-project";
  const taskSegment = taskId ? `task-${taskId}` : "project";

  return `${userId}/${projectSegment}/${taskSegment}/${finalFileName}`;
}

async function verifyProjectOwnership({
  supabase,
  userId,
  projectId,
}: {
  supabase: SupabaseServerClient;
  userId: string;
  projectId: string;
}) {
  const { data, error } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error("Failed to verify project ownership");
  }

  return Boolean(data?.id);
}

async function verifyTaskOwnership({
  supabase,
  userId,
  taskId,
}: {
  supabase: SupabaseServerClient;
  userId: string;
  taskId: number;
}) {
  const { data, error } = await supabase
    .from("tasks")
    .select("id, project_id")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error("Failed to verify task ownership");
  }

  return data || null;
}

async function removeUploadedFile(
  supabase: SupabaseServerClient,
  storagePath: string
) {
  const removed = await retryResourceMutation(() =>
    supabase.storage.from(STORAGE_BUCKET).remove([storagePath])
  );
  if (!removed) console.error("task_resource_upload_rollback_failed");
}

export async function POST(req: NextRequest) {
  let uploadedStoragePath: string | null = null;
  let supabase: SupabaseServerClient | null = null;

  try {
    supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json({ code: "UNAUTHORIZED", error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    const taskIdRaw = normalizeOptionalText(formData.get("task_id"));
    const parsedMetadata = UploadMetadataSchema.safeParse({
      project_id: normalizeOptionalText(formData.get("project_id")),
      task_id: taskIdRaw ? Number(taskIdRaw) : null,
      resource_type: normalizeOptionalText(formData.get("resource_type")),
      title: normalizeOptionalText(formData.get("title")),
      notes: normalizeOptionalText(formData.get("notes")),
    });

    if (!parsedMetadata.success) {
      return NextResponse.json(
        {
          code: "INVALID_REQUEST", error: "Invalid resource upload metadata",
          details: parsedMetadata.error.flatten(),
        },
        { status: 400 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ code: "INVALID_REQUEST", error: "File is required" }, { status: 400 });
    }

    if (file.size <= 0) {
      return NextResponse.json({ code: "INVALID_REQUEST", error: "File is empty" }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "File is too large. Maximum size is 10MB." },
        { status: 400 }
      );
    }

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Unsupported file type" },
        { status: 400 }
      );
    }

    const safeFileName = sanitizeFileName(file.name);

    if (safeFileName.length > 255) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "File name is too long" },
        { status: 400 }
      );
    }

    const input = parsedMetadata.data;
    const effectiveTitle = input.title || file.name.trim() || safeFileName;
    const projectId = input.project_id;
    const taskId = input.task_id;

    if (effectiveTitle.length > 160) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Resource title is too long" },
        { status: 400 }
      );
    }

    if (!projectId && !taskId) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Upload must be connected to a project or task" },
        { status: 400 }
      );
    }

    let resolvedProjectId = projectId;

    if (taskId) {
      const task = await verifyTaskOwnership({
        supabase,
        userId: user.id,
        taskId,
      });

      if (!task) {
        return NextResponse.json(
          { code: "NOT_FOUND", error: "Task not found or not allowed" },
          { status: 404 }
        );
      }

      if (!resolvedProjectId && task.project_id) {
        resolvedProjectId = task.project_id;
      }
    }

    if (resolvedProjectId) {
      const ownsProject = await verifyProjectOwnership({
        supabase,
        userId: user.id,
        projectId: resolvedProjectId,
      });

      if (!ownsProject) {
        return NextResponse.json(
          { code: "NOT_FOUND", error: "Project not found or not allowed" },
          { status: 404 }
        );
      }
    }

    const storagePath = createSafeStoragePath({
      userId: user.id,
      projectId: resolvedProjectId,
      taskId: taskId ? String(taskId) : null,
      fileName: file.name,
    });
    const arrayBuffer = await file.arrayBuffer();
    const detectedMime = detectResourceUploadMime(arrayBuffer, safeFileName);
    const declaredMime = file.type === "image/jpg" ? "image/jpeg" : file.type;
    const extension = getFileExtension(safeFileName);
    if (!detectedMime || detectedMime !== declaredMime ||
        (extension && !EXTENSIONS_BY_MIME[detectedMime]?.includes(extension))) {
      return publicApiError(400, "FILE_TYPE_MISMATCH", "This file does not match its selected file type.");
    }
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, arrayBuffer, {
        contentType: detectedMime,
        upsert: false,
      });

    if (uploadError) {
      console.error("task_resource_storage_upload_failed");
      return publicApiError(500, "RESOURCE_UPLOAD_FAILED", "Could not upload the file. Please try again.");
    }

    uploadedStoragePath = uploadData.path;

    const { data: resource, error: resourceError } = await supabase
      .from("task_resources")
      .insert({
        user_id: user.id,
        project_id: resolvedProjectId,
        task_id: taskId,
        resource_type:
          input.resource_type || RESOURCE_TYPE_BY_MIME[detectedMime] || "file",
        title: effectiveTitle,
        url: null,
        notes: input.notes,
        storage_path: uploadData.path,
        file_name: safeFileName,
        mime_type: detectedMime,
        size_bytes: file.size,
      })
      .select("*")
      .single();

    if (resourceError || !resource) {
      console.error("task_resource_upload_metadata_failed");
      await removeUploadedFile(supabase, uploadedStoragePath);
      uploadedStoragePath = null;
      return publicApiError(500, "RESOURCE_CREATE_FAILED", "Could not save the uploaded file. Please try again.");
    }

    uploadedStoragePath = null;

    return NextResponse.json({
      resource,
    });
  } catch {
    if (supabase && uploadedStoragePath) {
      await removeUploadedFile(supabase, uploadedStoragePath);
    }

    console.error("task_resource_upload_request_failed");
    return publicApiError(500, "RESOURCE_UPLOAD_FAILED", "Could not upload the file. Please try again.");
  }
}
