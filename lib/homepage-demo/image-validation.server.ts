import "server-only";

import { HomepageDemoExtractionError } from "@/lib/homepage-demo/errors";

/*
  Homepage demo screenshot input.

  Everything here runs before the challenge, admission and any AI call. The
  file's declared name, extension and MIME type are ignored: the format is
  decided by magic bytes alone, the container is walked with bounds checks,
  dimensions are read from the image header, and metadata chunks (EXIF, XMP,
  IPTC, text comments) are removed before the bytes are forwarded to the
  model. Nothing is written to storage.
*/

// Vercel functions accept at most 4.5 MB of request body, so the file itself
// is capped below that to leave room for the multipart envelope.
export const HOMEPAGE_DEMO_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
export const HOMEPAGE_DEMO_IMAGE_MIN_SIDE_PX = 16;
export const HOMEPAGE_DEMO_IMAGE_MAX_SIDE_PX = 8192;
export const HOMEPAGE_DEMO_IMAGE_MAX_PIXELS = 40_000_000;

export type HomepageDemoImageFormat = "png" | "jpeg" | "webp";

export type HomepageDemoValidatedImage = Readonly<{
  format: HomepageDemoImageFormat;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
  bytes: Uint8Array;
}>;

type ParsedImage = Readonly<{
  width: number;
  height: number;
  bytes: Uint8Array;
}>;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Ancillary PNG chunks that carry metadata or animation and are dropped or
// rejected. Everything else (including colour chunks) is kept byte-for-byte.
const PNG_DROPPED_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
const PNG_REJECTED_CHUNKS = new Set(["acTL", "fcTL", "fdAT"]);

// JPEG APPn segments that are kept: APP0 (JFIF), APP2 (ICC colour profile)
// and APP14 (Adobe colour transform, needed to decode some files). Every
// other APPn segment (EXIF, XMP, IPTC, maker notes) and COM is dropped.
const JPEG_KEPT_APP_MARKERS = new Set([0xe0, 0xe2, 0xee]);
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const WEBP_VP8X_ANIMATION_FLAG = 0x02;
const WEBP_VP8X_XMP_FLAG = 0x04;
const WEBP_VP8X_EXIF_FLAG = 0x08;

export function validateHomepageDemoImageInput(
  value: unknown
): HomepageDemoValidatedImage {
  if (!(value instanceof Uint8Array)) {
    throw invalidImage();
  }

  if (value.byteLength > HOMEPAGE_DEMO_IMAGE_MAX_BYTES) {
    throw new HomepageDemoExtractionError("image_input_too_large");
  }

  if (value.byteLength < 32) {
    throw invalidImage();
  }

  const format = detectFormat(value);
  let parsed: ParsedImage;

  try {
    switch (format) {
      case "png":
        parsed = sanitizePng(value);
        break;
      case "jpeg":
        parsed = sanitizeJpeg(value);
        break;
      case "webp":
        parsed = sanitizeWebp(value);
        break;
    }
  } catch (error) {
    if (error instanceof HomepageDemoExtractionError) {
      throw error;
    }

    throw invalidImage();
  }

  assertAcceptableDimensions(parsed.width, parsed.height);

  return {
    format,
    mimeType: toMimeType(format),
    width: parsed.width,
    height: parsed.height,
    bytes: parsed.bytes,
  };
}

export function toHomepageDemoImageDataUrl(
  image: HomepageDemoValidatedImage
): string {
  return `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString(
    "base64"
  )}`;
}

function detectFormat(bytes: Uint8Array): HomepageDemoImageFormat {
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    return "png";
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }

  if (readAscii(bytes, 0, 4) === "RIFF" && readAscii(bytes, 8, 4) === "WEBP") {
    return "webp";
  }

  throw invalidImage();
}

function assertAcceptableDimensions(width: number, height: number): void {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < HOMEPAGE_DEMO_IMAGE_MIN_SIDE_PX ||
    height < HOMEPAGE_DEMO_IMAGE_MIN_SIDE_PX ||
    width > HOMEPAGE_DEMO_IMAGE_MAX_SIDE_PX ||
    height > HOMEPAGE_DEMO_IMAGE_MAX_SIDE_PX ||
    width * height > HOMEPAGE_DEMO_IMAGE_MAX_PIXELS
  ) {
    throw new HomepageDemoExtractionError("invalid_image_input");
  }
}

function sanitizePng(bytes: Uint8Array): ParsedImage {
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawHeader = false;
  let sawData = false;
  let sawEnd = false;

  while (offset < bytes.byteLength) {
    const length = readUint32BE(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    const chunkEnd = offset + 12 + length;

    if (!/^[A-Za-z]{4}$/.test(type) || chunkEnd > bytes.byteLength) {
      throw invalidImage();
    }

    if (!sawHeader) {
      if (type !== "IHDR" || length !== 13) {
        throw invalidImage();
      }

      width = readUint32BE(bytes, offset + 8);
      height = readUint32BE(bytes, offset + 12);
      sawHeader = true;
    } else if (type === "IHDR") {
      throw invalidImage();
    }

    if (PNG_REJECTED_CHUNKS.has(type)) {
      throw invalidImage();
    }

    if (type === "IDAT") {
      sawData = true;
    }

    if (!PNG_DROPPED_CHUNKS.has(type)) {
      kept.push(bytes.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;

    if (type === "IEND") {
      sawEnd = true;
      break;
    }
  }

  if (!sawHeader || !sawData || !sawEnd) {
    throw invalidImage();
  }

  return { width, height, bytes: concat(kept) };
}

function sanitizeJpeg(bytes: Uint8Array): ParsedImage {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawFrame = false;

  while (offset < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      throw invalidImage();
    }

    // Fill bytes (0xFF padding) are allowed before a marker.
    let markerOffset = offset;

    while (bytes[markerOffset + 1] === 0xff) {
      markerOffset += 1;
    }

    const marker = bytes[markerOffset + 1];

    if (marker === undefined) {
      throw invalidImage();
    }

    const segmentStart = markerOffset;

    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      throw invalidImage();
    }

    if (marker === 0xd9) {
      throw invalidImage();
    }

    const length = readUint16BE(bytes, segmentStart + 2);
    const segmentEnd = segmentStart + 2 + length;

    if (length < 2 || segmentEnd > bytes.byteLength) {
      throw invalidImage();
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (length < 8 || sawFrame) {
        throw invalidImage();
      }

      height = readUint16BE(bytes, segmentStart + 5);
      width = readUint16BE(bytes, segmentStart + 7);
      sawFrame = true;
    }

    if (marker === 0xda) {
      if (!sawFrame) {
        throw invalidImage();
      }

      // Start of scan: the rest is entropy-coded data, copied verbatim.
      kept.push(bytes.subarray(segmentStart));

      return { width, height, bytes: concat(kept) };
    }

    const isApp = marker >= 0xe0 && marker <= 0xef;
    const dropped = marker === 0xfe || (isApp && !JPEG_KEPT_APP_MARKERS.has(marker));

    if (!dropped) {
      kept.push(bytes.subarray(segmentStart, segmentEnd));
    }

    offset = segmentEnd;
  }

  throw invalidImage();
}

function sanitizeWebp(bytes: Uint8Array): ParsedImage {
  const riffSize = readUint32LE(bytes, 4);

  if (riffSize + 8 > bytes.byteLength || riffSize < 12) {
    throw invalidImage();
  }

  const end = 8 + riffSize;
  const kept: Uint8Array[] = [];
  let offset = 12;
  let width = 0;
  let height = 0;
  let sawImage = false;
  let vp8xIndex = -1;
  let isExtended = false;

  while (offset < end) {
    const type = readAscii(bytes, offset, 4);
    const size = readUint32LE(bytes, offset + 4);
    const padded = size + (size % 2);
    const chunkEnd = offset + 8 + padded;

    if (!/^[A-Z0-9 ]{4}$/.test(type) || chunkEnd > end) {
      throw invalidImage();
    }

    const data = offset + 8;

    if (offset === 12) {
      if (type === "VP8X") {
        if (size < 10) {
          throw invalidImage();
        }

        isExtended = true;

        if ((bytes[data] ?? 0) & WEBP_VP8X_ANIMATION_FLAG) {
          throw invalidImage();
        }

        width = readUint24LE(bytes, data + 4) + 1;
        height = readUint24LE(bytes, data + 7) + 1;
      } else if (type !== "VP8 " && type !== "VP8L") {
        throw invalidImage();
      }
    }

    if (type === "ANIM" || type === "ANMF") {
      throw invalidImage();
    }

    if (type === "VP8 " || type === "VP8L") {
      if (sawImage) {
        throw invalidImage();
      }

      const dimensions =
        type === "VP8 " ? readVp8Dimensions(bytes, data, size) : readVp8lDimensions(bytes, data, size);

      if (!isExtended) {
        width = dimensions.width;
        height = dimensions.height;
      }

      sawImage = true;
    }

    if (type !== "EXIF" && type !== "XMP ") {
      if (type === "VP8X") {
        vp8xIndex = kept.length;
      }

      kept.push(bytes.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;
  }

  if (!sawImage) {
    throw invalidImage();
  }

  if (vp8xIndex >= 0) {
    const original = kept[vp8xIndex];

    if (original === undefined) {
      throw invalidImage();
    }

    const vp8x = new Uint8Array(original);
    vp8x[8] = (vp8x[8] ?? 0) & ~(WEBP_VP8X_EXIF_FLAG | WEBP_VP8X_XMP_FLAG);
    kept[vp8xIndex] = vp8x;
  }

  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 4), 0);
  writeUint32LE(header, 4, body.byteLength + 4);
  header.set(bytes.subarray(8, 12), 8);

  return { width, height, bytes: concat([header, body]) };
}

function readVp8Dimensions(
  bytes: Uint8Array,
  data: number,
  size: number
): Readonly<{ width: number; height: number }> {
  if (
    size < 10 ||
    bytes[data + 3] !== 0x9d ||
    bytes[data + 4] !== 0x01 ||
    bytes[data + 5] !== 0x2a
  ) {
    throw invalidImage();
  }

  return {
    width: readUint16LE(bytes, data + 6) & 0x3fff,
    height: readUint16LE(bytes, data + 8) & 0x3fff,
  };
}

function readVp8lDimensions(
  bytes: Uint8Array,
  data: number,
  size: number
): Readonly<{ width: number; height: number }> {
  if (size < 5 || bytes[data] !== 0x2f) {
    throw invalidImage();
  }

  const bits = readUint32LE(bytes, data + 1);

  return {
    width: (bits & 0x3fff) + 1,
    height: ((bits >>> 14) & 0x3fff) + 1,
  };
}

function toMimeType(
  format: HomepageDemoImageFormat
): HomepageDemoValidatedImage["mimeType"] {
  switch (format) {
    case "png":
      return "image/png";
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
  }
}

function invalidImage(): HomepageDemoExtractionError {
  return new HomepageDemoExtractionError("invalid_image_input");
}

function readByte(bytes: Uint8Array, offset: number): number {
  const value = bytes[offset];

  if (value === undefined) {
    throw invalidImage();
  }

  return value;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.byteLength) {
    return "";
  }

  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (readByte(bytes, offset) << 8) | readByte(bytes, offset + 1);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return readByte(bytes, offset) | (readByte(bytes, offset + 1) << 8);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (
    readByte(bytes, offset) |
    (readByte(bytes, offset + 1) << 8) |
    (readByte(bytes, offset + 2) << 16)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    readByte(bytes, offset) * 0x1000000 +
    ((readByte(bytes, offset + 1) << 16) |
      (readByte(bytes, offset + 2) << 8) |
      readByte(bytes, offset + 3))
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    readByte(bytes, offset) +
    readByte(bytes, offset + 1) * 0x100 +
    readByte(bytes, offset + 2) * 0x10000 +
    readByte(bytes, offset + 3) * 0x1000000
  );
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }

  return output;
}
