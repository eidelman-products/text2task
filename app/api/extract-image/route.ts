import { NextRequest, NextResponse } from "next/server";
import {
  extractProjectFromImage,
  ImageExtractionError,
} from "@/lib/extraction/image-extraction.server";
import { scheduleFirstExtractAnalytics } from "@/lib/analytics/seo-funnel-events.server";
import { aiQuotaErrorResponse, extractUsageResponse, readAiRequestId, runAiAction } from "@/lib/ai/quota.server";
import { createClient } from "@/lib/supabase/server";
import { respondWithExtractionProgress } from "@/lib/extraction/extraction-progress.server";
import type { ReportExtractionStep } from "@/lib/extraction/extraction-progress";

function getImageExtractionErrorStatus(error: ImageExtractionError) {
  if (error.code === "image_extraction_timeout") {
    return 504;
  }

  if (error.code === "invalid_model_output") {
    return 502;
  }

  return 500;
}

function getImageExtractionClientMessage(error: ImageExtractionError) {
  if (error.code === "extraction_configuration_error") {
    return "Missing OPENAI_API_KEY";
  }

  if (error.code === "invalid_model_output") {
    return error.message === "Model returned invalid JSON"
      ? "Model returned invalid JSON"
      : "Model returned invalid structure";
  }

  return "Failed to extract tasks from image";
}

function logExtractImageFailure({
  error,
  startedAt,
}: {
  error: unknown;
  startedAt: number;
}) {
  console.error("Extract image API error:", {
    route: "image",
    category:
      error instanceof ImageExtractionError ? error.code : "unexpected_error",
    elapsedMs: Date.now() - startedAt,
  });
}

export function POST(req: NextRequest) {
  return respondWithExtractionProgress(req, (signal, progress) => handlePost(req, signal, progress));
}

async function handlePost(req: NextRequest, signal: AbortSignal, progress?: ReportExtractionStep) {
  const startedAt = Date.now();

  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user?.id || !user.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("image");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Image file is required" },
        { status: 400 }
      );
    }

    const allowedTypes = [
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
      "image/gif",
    ];

    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { error: "Unsupported image type" },
        { status: 400 }
      );
    }

    const bytes = await file.arrayBuffer();
    const base64 = Buffer.from(bytes).toString("base64");
    const dataUrl = `data:${file.type};base64,${base64}`;

    const { result: extractionResult, usage } = await runAiAction({
      userId: user.id,
      email: user.email,
      requestId: readAiRequestId(req),
      action: "extract_image",
      signal,
    }, (provider) => {
      const timeZone = formData.get("timeZone");
      return extractProjectFromImage({ dataUrl, timeZone: typeof timeZone === "string" && timeZone.length <= 100 ? timeZone : undefined }, provider, progress);
    });
    const extractUsage = extractUsageResponse(usage);

    try {
      scheduleFirstExtractAnalytics({
        request: req,
        userId: user.id,
        firstExtract: usage?.first_extract === true,
        source: "image",
      });
    } catch {
      // Measurement is best-effort and must not affect extraction success.
    }

    return NextResponse.json({
      success: true,
      tasks: extractionResult.tasks,
      raw_input: extractionResult.raw_input,
      project: extractionResult.project,
      usage: extractUsage,
    });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;

    logExtractImageFailure({ error, startedAt });

    if (error instanceof ImageExtractionError) {
      return NextResponse.json(
        { error: getImageExtractionClientMessage(error) },
        { status: getImageExtractionErrorStatus(error) }
      );
    }

    return NextResponse.json(
      { error: "Failed to extract tasks from image" },
      { status: 500 }
    );
  }
}
