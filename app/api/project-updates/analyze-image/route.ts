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

function errorResponse(status: number, error: string) {
  return NextResponse.json<AnalyzeProjectUpdateV2Response>(
    { ok: false, error },
    { status }
  );
}

function analysisErrorResponse(status: number) {
  if (status === 401) {
    return errorResponse(401, "Unauthorized.");
  }
  if (status === 404) {
    return errorResponse(404, "Project not found.");
  }
  return errorResponse(status, ANALYSIS_FAILED);
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.id) {
      return errorResponse(401, "Unauthorized.");
    }

    if (Number(request.headers.get("content-length")) > MAX_MULTIPART_REQUEST_BYTES) {
      return errorResponse(413, IMAGE_TOO_LARGE);
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return errorResponse(400, "Invalid image analysis request.");
    }

    const projectField = formData.get("projectId");
    const projectId = typeof projectField === "string" ? projectField.trim() : "";
    const image = formData.get("image");

    if (!projectId) {
      return errorResponse(400, "Project id is required.");
    }
    if (!(image instanceof File)) {
      return errorResponse(400, "Image file is required.");
    }

    try {
      validateProjectUpdateImageFile(image);
    } catch (error) {
      if (error instanceof ProjectUpdateImageError) {
        return errorResponse(
          error.status,
          error.status === 413 ? IMAGE_TOO_LARGE : "Invalid image file."
        );
      }
      throw error;
    }

    const ownership = await loadProjectUpdateContext(projectId);
    if (!ownership.ok) {
      return analysisErrorResponse(ownership.status);
    }
    if (ownership.userId !== user.id) {
      return errorResponse(404, "Project not found.");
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
      }, { provider });
      if (!analysis.response.ok) console.error("project_update_image_analysis_failed");
      return analysis;
    }, (result) => result.response.ok);

    if (!result.response.ok) {
      return analysisErrorResponse(result.status);
    }

    return NextResponse.json<AnalyzeProjectUpdateV2Response>(result.response, {
      status: result.status,
    });
  } catch (error) {
    const quotaResponse = aiQuotaErrorResponse(error);
    if (quotaResponse) return quotaResponse;

    console.error("project_update_image_request_failed");
    return errorResponse(500, ANALYSIS_FAILED);
  }
}
