import "server-only";

import {
  extractProjectFromText,
  TextExtractionError,
} from "@/lib/extraction/text-extraction.server";
import {
  extractProjectFromImage,
  ImageExtractionError,
} from "@/lib/extraction/image-extraction.server";
import { HomepageDemoExtractionError } from "@/lib/homepage-demo/errors";
import {
  toHomepageDemoImageDataUrl,
  type HomepageDemoValidatedImage,
} from "@/lib/homepage-demo/image-validation.server";
import { validateHomepageDemoTextInput } from "@/lib/homepage-demo/extraction-validation.server";
import {
  isHomepageDemoJsonObject,
  omitUndefinedHomepageDemoDraftFields,
  type HomepageDemoJsonObject,
} from "@/lib/homepage-demo/json-validation";
import type { HomepageDemoTextExtractionArtifact } from "@/lib/homepage-demo/types";

const HOMEPAGE_DEMO_TEXT_SCHEMA_VERSION = "homepage-demo-draft-v1";
const HOMEPAGE_DEMO_TEXT_ENGINE_VERSION = "text-extraction-v1";
const HOMEPAGE_DEMO_IMAGE_ENGINE_VERSION = "image-extraction-v1";

export async function extractHomepageDemoText(
  input: unknown,
  timeZone?: string
): Promise<HomepageDemoTextExtractionArtifact> {
  const validatedText = validateHomepageDemoTextInput(input);

  let extractionResult: unknown;

  try {
    // The Review draft stores the existing extraction schema directly; any
    // task.raw_input values come from the validated, trimmed input here.
    extractionResult = await extractProjectFromText({ input: validatedText, timeZone });
  } catch (error) {
    throw mapTextExtractionError(error);
  }

  return {
    normalizedResult: validateNormalizedResult(extractionResult),
    schemaVersion: HOMEPAGE_DEMO_TEXT_SCHEMA_VERSION,
    engineVersion: HOMEPAGE_DEMO_TEXT_ENGINE_VERSION,
  };
}

export async function extractHomepageDemoImage(
  image: HomepageDemoValidatedImage,
  timeZone?: string
): Promise<HomepageDemoTextExtractionArtifact> {
  let extractionResult: unknown;

  try {
    // Only the validated, metadata-stripped bytes are forwarded. They are
    // held in memory for this one call and never written to storage.
    extractionResult = await extractProjectFromImage({
      dataUrl: toHomepageDemoImageDataUrl(image),
      timeZone,
    });
  } catch (error) {
    throw mapImageExtractionError(error);
  }

  return {
    normalizedResult: validateNormalizedResult(extractionResult),
    schemaVersion: HOMEPAGE_DEMO_TEXT_SCHEMA_VERSION,
    engineVersion: HOMEPAGE_DEMO_IMAGE_ENGINE_VERSION,
  };
}

function mapImageExtractionError(error: unknown): HomepageDemoExtractionError {
  if (error instanceof HomepageDemoExtractionError) {
    return error;
  }

  if (error instanceof ImageExtractionError) {
    if (error.code === "image_extraction_timeout") {
      return new HomepageDemoExtractionError("text_extraction_timeout");
    }

    if (error.code === "invalid_model_output") {
      return new HomepageDemoExtractionError("text_extraction_invalid_result");
    }
  }

  return new HomepageDemoExtractionError("text_extraction_unavailable");
}

function validateNormalizedResult(value: unknown): HomepageDemoJsonObject {
  const draft = omitUndefinedHomepageDemoDraftFields(value);
  if (!isHomepageDemoJsonObject(draft)) {
    throw new HomepageDemoExtractionError("text_extraction_invalid_result");
  }

  return draft;
}

function mapTextExtractionError(error: unknown): HomepageDemoExtractionError {
  if (error instanceof HomepageDemoExtractionError) {
    return error;
  }

  if (error instanceof TextExtractionError) {
    if (error.code === "extraction_timeout") {
      return new HomepageDemoExtractionError("text_extraction_timeout");
    }

    if (error.code === "invalid_model_output") {
      return new HomepageDemoExtractionError("text_extraction_invalid_result");
    }
  }

  return new HomepageDemoExtractionError("text_extraction_unavailable");
}
