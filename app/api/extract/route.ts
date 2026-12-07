import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  extractProjectFromText,
  TextExtractionError,
} from "@/lib/extraction/text-extraction.server";
import { scheduleFirstExtractAnalytics } from "@/lib/analytics/seo-funnel-events.server";
import { aiQuotaErrorResponse, extractUsageResponse, readAiRequestId, runAiAction } from "@/lib/ai/quota.server";
import { createClient } from "@/lib/supabase/server";
import { respondWithExtractionProgress } from "@/lib/extraction/extraction-progress.server";
import type { ReportExtractionStep } from "@/lib/extraction/extraction-progress";

const ExtractRequestSchema = z.object({
  timeZone: z.string().trim().min(1).max(100).optional(),
  input: z.string().min(1, "Input is required"),
});

function buildExtractionErrorResponse(error: TextExtractionError) {
  console.error("Text extraction failed:", {
    errorCode: error.code,
  });

  if (error.code === "invalid_model_output") {
    return NextResponse.json({ code: "INVALID_MODEL_OUTPUT", error: "Could not extract tasks from this text. Please try again." }, { status: 502 });
  }

  if (error.code === "extraction_timeout") {
    return NextResponse.json(
      { code: "UPSTREAM_TIMEOUT", error: "Failed to extract tasks" },
      { status: 504 }
    );
  }

  if (error.code === "extraction_configuration_error") {
    return NextResponse.json(
      { code: "EXTRACTION_UNAVAILABLE", error: "Task extraction is temporarily unavailable." },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { code: "INTERNAL_ERROR", error: "Failed to extract tasks" },
    { status: 500 }
  );
}

export function POST(req: NextRequest) {
  return respondWithExtractionProgress(req, (signal, progress) => handlePost(req, signal, progress));
}

async function handlePost(req: NextRequest, signal: AbortSignal, progress?: ReportExtractionStep) {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return NextResponse.json(
        { code: "EXTRACTION_UNAVAILABLE", error: "Task extraction is temporarily unavailable." },
        { status: 500 }
      );
    }

    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user?.id || !user.email) {
      return NextResponse.json({ code: "UNAUTHORIZED", error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsedBody = ExtractRequestSchema.safeParse(body);

    if (!parsedBody.success) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Invalid request body" },
        { status: 400 }
      );
    }

    const { result: extractionResult, usage } = await runAiAction({
      userId: user.id,
      email: user.email,
      requestId: readAiRequestId(req),
      action: "extract_text",
      signal,
    }, (provider) => extractProjectFromText(parsedBody.data, provider, progress));
    const extractUsage = extractUsageResponse(usage);

    try {
      scheduleFirstExtractAnalytics({
        request: req,
        userId: user.id,
        firstExtract: usage?.first_extract === true,
        source: "text",
      });
    } catch {
      // Measurement is best-effort and must not affect extraction success.
    }

    return NextResponse.json({
      success: true,
      tasks: extractionResult.tasks,
      ...(extractionResult.project !== undefined
        ? { project: extractionResult.project }
        : {}),
      usage: extractUsage,
    });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;

    if (error instanceof TextExtractionError) return buildExtractionErrorResponse(error);
    console.error("Extract API error");

    return NextResponse.json(
      { code: "INTERNAL_ERROR", error: "Failed to extract tasks" },
      { status: 500 }
    );
  }
}
