import { analysisError, projectUpdateAnalysisError } from "@/lib/project-updates/project-update-analysis-response.server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { aiQuotaErrorResponse, readAiRequestId, runAiAction } from "@/lib/ai/quota.server";
import { loadProjectUpdateContext } from "@/lib/project-updates/project-update-context.server";

import {
  analyzeProjectUpdateV2,
  type AnalyzeProjectUpdateV2Response,
} from "@/lib/project-updates/v2/project-update-v2-analyzer.server";

const ANALYSIS_FAILED = "Could not analyze the project update.";
const ProjectUpdateSourceTypeSchema = z.enum(["text", "image", "email", "manual"]);

const AnalyzeProjectUpdateRequestSchema = z.object({
  projectId: z.string().min(1, "Project id is required."),
  rawInput: z.string().min(1, "Client update message is required.").max(20000),
  sourceType: ProjectUpdateSourceTypeSchema.optional().default("text"),
  timeZone: z.string().trim().min(1).max(100).optional(),
});

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return analysisError(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const parsedBody = AnalyzeProjectUpdateRequestSchema.safeParse(body);

  if (!parsedBody.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_REQUEST",
        error: "Invalid project update analysis request.",
        details: parsedBody.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const { projectId, rawInput, sourceType, timeZone } = parsedBody.data;
    const context = await loadProjectUpdateContext(projectId);
    if (!context.ok) {
      if (context.status >= 500) console.error("project_update_text_context_failed");
      return projectUpdateAnalysisError(context.status, ANALYSIS_FAILED);
    }

    const { result } = await runAiAction({
      userId: context.userId,
      requestId: readAiRequestId(request),
      action: "analyze_text",
    }, (provider) => analyzeProjectUpdateV2({
      projectId,
      rawInput,
      sourceType: sourceType === "image" ? "image" : "text",
    }, { context, provider, timeZone }), (result) => result.response.ok);

    if (!result.response.ok) {
      console.error("project_update_text_analysis_failed", { status: result.status });
      return projectUpdateAnalysisError(result.status, ANALYSIS_FAILED);
    }

    return NextResponse.json<AnalyzeProjectUpdateV2Response>(result.response, {
      status: result.status,
    });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;

    console.error("project_update_text_request_failed");
    return projectUpdateAnalysisError(500, ANALYSIS_FAILED);
  }
}
