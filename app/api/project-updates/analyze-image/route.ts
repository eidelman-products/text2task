import { analysisError, projectUpdateAnalysisError } from "@/lib/project-updates/project-update-analysis-response.server";
import { NextRequest, NextResponse } from "next/server";

import { aiQuotaErrorResponse, readAiRequestId, runAiAction } from "@/lib/ai/quota.server";
import { loadProjectUpdateContext } from "@/lib/project-updates/project-update-context.server";
import { createClient } from "@/lib/supabase/server";
import {
  analyzeProjectUpdateV2,
  type AnalyzeProjectUpdateV2Response,
} from "@/lib/project-updates/v2/project-update-v2-analyzer.server";
import {
  extractProjectUpdateImageInstructions,
  MAX_IMAGE_SIZE_BYTES,
  ProjectUpdateImageError,
  validateProjectUpdateImageFile,
} from "@/lib/project-updates/project-update-image.server";

const MAX_MULTIPART_REQUEST_BYTES = MAX_IMAGE_SIZE_BYTES + 64 * 1024;
const IMAGE_TOO_LARGE = "Image upload is too large.";
const ANALYSIS_FAILED = "Could not analyze the project update image.";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.id) {
      return projectUpdateAnalysisError(401, ANALYSIS_FAILED);
    }

    if (Number(request.headers.get("content-length")) > MAX_MULTIPART_REQUEST_BYTES) {
      return analysisError(413, "FILE_TOO_LARGE", IMAGE_TOO_LARGE);
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return analysisError(400, "INVALID_REQUEST", "Invalid image analysis request.");
    }

    const projectField = formData.get("projectId");
    const projectId = typeof projectField === "string" ? projectField.trim() : "";
    const image = formData.get("image");
    const timeZoneField = formData.get("timeZone");
    const timeZone = typeof timeZoneField === "string" && timeZoneField.length <= 100 ? timeZoneField : undefined;

    if (!projectId) {
      return analysisError(400, "INVALID_REQUEST", "Project id is required.");
    }
    if (!(image instanceof File)) {
      return analysisError(400, "INVALID_REQUEST", "Image file is required.");
    }

    try {
      validateProjectUpdateImageFile(image);
    } catch (error) {
      if (error instanceof ProjectUpdateImageError) {
        return error.status === 413
          ? analysisError(413, "FILE_TOO_LARGE", IMAGE_TOO_LARGE)
          : analysisError(error.status, "INVALID_IMAGE", "Invalid image file.");
      }
      throw error;
    }

    const ownership = await loadProjectUpdateContext(projectId);
    if (!ownership.ok) {
      if (ownership.status >= 500) console.error("project_update_image_context_failed");
      return projectUpdateAnalysisError(ownership.status, ANALYSIS_FAILED);
    }
    if (ownership.userId !== user.id) {
      return projectUpdateAnalysisError(404, ANALYSIS_FAILED);
    }

    const { result } = await runAiAction({
      userId: user.id,
      requestId: readAiRequestId(request),
      action: "analyze_image",
    }, async (provider) => {
      let imageResult: Awaited<ReturnType<typeof extractProjectUpdateImageInstructions>>;
      try {
        imageResult = await extractProjectUpdateImageInstructions(image, provider);
      } catch (error) {
        console.error("project_update_image_extraction_failed");
        return {
          status: error instanceof ProjectUpdateImageError ? error.status : 502,
          response: { ok: false as const, error: ANALYSIS_FAILED },
        };
      }
      const unifiedRawInput =
        imageResult.rawInput?.trim() ||
        imageResult.extraction.rawTranscription?.trim() ||
        "Uploaded screenshot update";

      const analysis = await analyzeProjectUpdateV2({
        projectId,
        rawInput: unifiedRawInput,
        sourceType: "image",
      }, { provider, context: ownership, timeZone, evidenceInput: imageResult.extraction?.rawTranscription });
      if (!analysis.response.ok) console.error("project_update_image_analysis_failed");
      return analysis;
    }, (result) => result.response.ok);

    if (!result.response.ok) {
      return projectUpdateAnalysisError(result.status, ANALYSIS_FAILED);
    }

    return NextResponse.json<AnalyzeProjectUpdateV2Response>(result.response, {
      status: result.status,
    });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;

    console.error("project_update_image_request_failed");
    return projectUpdateAnalysisError(500, ANALYSIS_FAILED);
  }
}
