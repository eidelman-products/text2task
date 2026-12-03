import "server-only";

import { NextResponse } from "next/server";

export function projectUpdateAnalysisError(status: number, failureMessage: string) {
  switch (status) {
    case 400:
      return analysisError(400, "INVALID_REQUEST", "Check the project update and try again.");
    case 401:
      return analysisError(401, "UNAUTHORIZED", "Unauthorized.");
    case 404:
      return analysisError(404, "PROJECT_NOT_FOUND", "Project not found.");
    case 413:
      return analysisError(413, "FILE_TOO_LARGE", "Image upload is too large.");
    default:
      return analysisError(status, "PROJECT_UPDATE_ANALYSIS_FAILED", failureMessage);
  }
}

export function analysisError(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, { status });
}
