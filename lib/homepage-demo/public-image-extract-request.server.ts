import "server-only";

import { HOMEPAGE_DEMO_CONFIG } from "@/lib/homepage-demo/config.server";
import {
  HomepageDemoPublicRequestError,
  isHomepageDemoPublicRequestError,
} from "@/lib/homepage-demo/errors";
import { HOMEPAGE_DEMO_IMAGE_MAX_BYTES } from "@/lib/homepage-demo/image-validation.server";

// The image plus three short tokens and the multipart envelope.
export const HOMEPAGE_DEMO_PUBLIC_IMAGE_REQUEST_MAX_BYTES =
  HOMEPAGE_DEMO_IMAGE_MAX_BYTES + 64 * 1024;

const TOKEN_FIELD_MAX_LENGTH = 4096;
const IMAGE_FIELD = "image";
const TOKEN_FIELDS = ["challengeToken", "publicToken", "idempotencyToken"] as const;
const ALLOWED_FIELDS = new Set<string>([IMAGE_FIELD, ...TOKEN_FIELDS]);

export type HomepageDemoPublicImageExtractRequest = Readonly<{
  image: Uint8Array;
  challengeToken: string;
  publicToken: string;
  idempotencyToken: string;
}>;

export function isHomepageDemoImageExtractRequest(headers: Headers): boolean {
  const contentType = headers.get("content-type");

  if (contentType === null) {
    return false;
  }

  return (
    contentType.split(";")[0]?.trim().toLowerCase() === "multipart/form-data"
  );
}

export function assertHomepageDemoPublicImageExtractEnabled(): void {
  if (!HOMEPAGE_DEMO_CONFIG.enabled || !HOMEPAGE_DEMO_CONFIG.imageEnabled) {
    throw new HomepageDemoPublicRequestError("homepage_demo_disabled");
  }
}

export async function readHomepageDemoPublicImageExtractRequest(
  request: Request
): Promise<HomepageDemoPublicImageExtractRequest> {
  const contentType = validateMultipartContentType(request.headers);
  validateContentEncoding(request.headers);
  enforceContentLengthLimit(request.headers);

  if (request.body === null) {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  const body = await readBoundedRequestBody(request.body);
  let formData: FormData;

  try {
    formData = await new Response(body, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  return await parseFormData(formData);
}

async function parseFormData(
  formData: FormData
): Promise<HomepageDemoPublicImageExtractRequest> {
  const seen = new Set<string>();

  for (const [name] of formData.entries()) {
    if (!ALLOWED_FIELDS.has(name) || seen.has(name)) {
      throw new HomepageDemoPublicRequestError("invalid_request_body");
    }

    seen.add(name);
  }

  if (seen.size !== ALLOWED_FIELDS.size) {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  const image = formData.get(IMAGE_FIELD);

  if (!(image instanceof Blob)) {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  // The declared file name and MIME type are deliberately ignored; the image
  // module decides the format from magic bytes.
  if (image.size > HOMEPAGE_DEMO_IMAGE_MAX_BYTES) {
    throw new HomepageDemoPublicRequestError("request_body_too_large");
  }

  const tokens = TOKEN_FIELDS.map((field) => {
    const value = formData.get(field);

    if (typeof value !== "string" || value.length > TOKEN_FIELD_MAX_LENGTH) {
      throw new HomepageDemoPublicRequestError("invalid_request_body");
    }

    return value;
  });

  return {
    image: new Uint8Array(await image.arrayBuffer()),
    challengeToken: tokens[0] ?? "",
    publicToken: tokens[1] ?? "",
    idempotencyToken: tokens[2] ?? "",
  };
}

function validateMultipartContentType(headers: Headers): string {
  const contentType = headers.get("content-type");

  if (
    contentType === null ||
    contentType.length === 0 ||
    contentType.length > 200 ||
    contentType.trim() !== contentType ||
    contentType.includes(",")
  ) {
    throw new HomepageDemoPublicRequestError("invalid_request_content_type");
  }

  const [mediaType, ...parameters] = contentType
    .split(";")
    .map((part) => part.trim());

  if (mediaType?.toLowerCase() !== "multipart/form-data") {
    throw new HomepageDemoPublicRequestError("invalid_request_content_type");
  }

  const boundaries = parameters.filter((parameter) =>
    /^boundary=/i.test(parameter)
  );

  if (
    boundaries.length !== 1 ||
    parameters.length !== 1 ||
    !/^boundary=("?)[0-9A-Za-z'()+_,./:=?-]{1,70}\1$/i.test(boundaries[0] ?? "")
  ) {
    throw new HomepageDemoPublicRequestError("invalid_request_content_type");
  }

  return contentType;
}

function validateContentEncoding(headers: Headers): void {
  const contentEncoding = headers.get("content-encoding");

  if (contentEncoding === null) {
    return;
  }

  if (
    contentEncoding.includes(",") ||
    contentEncoding.trim().toLowerCase() !== "identity"
  ) {
    throw new HomepageDemoPublicRequestError("unsupported_request_encoding");
  }
}

function enforceContentLengthLimit(headers: Headers): void {
  const contentLength = headers.get("content-length");

  if (contentLength === null) {
    return;
  }

  if (!/^(0|[1-9]\d*)$/.test(contentLength)) {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  const contentLengthBytes = Number(contentLength);

  if (
    !Number.isSafeInteger(contentLengthBytes) ||
    contentLengthBytes > HOMEPAGE_DEMO_PUBLIC_IMAGE_REQUEST_MAX_BYTES
  ) {
    throw new HomepageDemoPublicRequestError("request_body_too_large");
  }
}

async function readBoundedRequestBody(
  body: ReadableStream<Uint8Array>
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      if (!(value instanceof Uint8Array)) {
        throw new HomepageDemoPublicRequestError("invalid_request_body");
      }

      const nextTotalBytes = totalBytes + value.byteLength;

      if (nextTotalBytes > HOMEPAGE_DEMO_PUBLIC_IMAGE_REQUEST_MAX_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // Best-effort cleanup only.
        }

        throw new HomepageDemoPublicRequestError("request_body_too_large");
      }

      chunks.push(value);
      totalBytes = nextTotalBytes;
    }
  } catch (error) {
    if (isHomepageDemoPublicRequestError(error)) {
      throw error;
    }

    throw new HomepageDemoPublicRequestError("invalid_request_body");
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new HomepageDemoPublicRequestError("invalid_request_body");
  }

  const output = new Uint8Array(new ArrayBuffer(totalBytes));
  let offset = 0;

  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return output;
}
