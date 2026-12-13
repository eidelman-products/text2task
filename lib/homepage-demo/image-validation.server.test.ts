import { describe, expect, it } from "vitest";

import { HomepageDemoExtractionError } from "@/lib/homepage-demo/errors";
import {
  HOMEPAGE_DEMO_IMAGE_MAX_BYTES,
  toHomepageDemoImageDataUrl,
  validateHomepageDemoImageInput,
} from "@/lib/homepage-demo/image-validation.server";

const ascii = (value: string) => Uint8Array.from(value, (char) => char.charCodeAt(0));

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function u32be(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function u32le(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

function u24le(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff);
}

function u16be(value: number): Uint8Array {
  return Uint8Array.of((value >>> 8) & 0xff, value & 0xff);
}

function contains(haystack: Uint8Array, needle: string): boolean {
  return Buffer.from(haystack).includes(Buffer.from(needle, "latin1"));
}

// --- PNG -------------------------------------------------------------------

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

function pngChunk(type: string, data: Uint8Array = new Uint8Array()): Uint8Array {
  // CRC is not checked by the validator; the model decoder will check it.
  return concat(u32be(data.byteLength), ascii(type), data, new Uint8Array(4));
}

function ihdr(width: number, height: number): Uint8Array {
  return pngChunk("IHDR", concat(u32be(width), u32be(height), Uint8Array.of(8, 2, 0, 0, 0)));
}

function png(...chunks: readonly Uint8Array[]): Uint8Array {
  return concat(PNG_SIGNATURE, ...chunks);
}

const IDAT = pngChunk("IDAT", Uint8Array.of(0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1));
const IEND = pngChunk("IEND");

// --- JPEG ------------------------------------------------------------------

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(0xff, marker), u16be(payload.byteLength + 2), payload);
}

function sof0(width: number, height: number): Uint8Array {
  return jpegSegment(
    0xc0,
    concat(Uint8Array.of(8), u16be(height), u16be(width), Uint8Array.of(1, 1, 0x11, 0))
  );
}

const JPEG_SOS = concat(
  jpegSegment(0xda, Uint8Array.of(1, 1, 0, 0, 0x3f, 0)),
  Uint8Array.of(0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x11, 0x22, 0x33, 0x44),
  Uint8Array.of(0xff, 0xd9)
);

function jpeg(...segments: readonly Uint8Array[]): Uint8Array {
  return concat(Uint8Array.of(0xff, 0xd8), ...segments);
}

// --- WebP ------------------------------------------------------------------

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const pad = data.byteLength % 2 === 1 ? Uint8Array.of(0) : new Uint8Array();
  return concat(ascii(type), u32le(data.byteLength), data, pad);
}

function vp8l(width: number, height: number): Uint8Array {
  const bits = (width - 1) | ((height - 1) << 14);
  return riffChunk("VP8L", concat(Uint8Array.of(0x2f), u32le(bits >>> 0), new Uint8Array(11)));
}

function vp8x(flags: number, width: number, height: number): Uint8Array {
  return riffChunk("VP8X", concat(Uint8Array.of(flags, 0, 0, 0), u24le(width - 1), u24le(height - 1)));
}

function webp(...chunks: readonly Uint8Array[]): Uint8Array {
  const body = concat(ascii("WEBP"), ...chunks);
  return concat(ascii("RIFF"), u32le(body.byteLength), body);
}

function expectInvalid(value: unknown, code = "invalid_image_input"): void {
  let caught: unknown;
  try {
    validateHomepageDemoImageInput(value);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(HomepageDemoExtractionError);
  expect((caught as HomepageDemoExtractionError).code).toBe(code);
}

describe("validateHomepageDemoImageInput: format detection", () => {
  it("decides the format from magic bytes, never from a name or MIME type", () => {
    expect(validateHomepageDemoImageInput(png(ihdr(64, 48), IDAT, IEND)).format).toBe("png");
    expect(validateHomepageDemoImageInput(jpeg(sof0(64, 48), JPEG_SOS)).format).toBe("jpeg");
    expect(validateHomepageDemoImageInput(webp(vp8l(64, 48))).format).toBe("webp");
  });

  it.each([
    ["plain text named .png", ascii("This is not an image, just text pretending to be a png file.")],
    ["an HTML page", ascii("<!doctype html><html><body><script>alert(1)</script></body></html>")],
    ["an SVG", ascii('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"></svg>')],
    ["a PDF", concat(ascii("%PDF-1.7\n"), new Uint8Array(64))],
    ["a GIF (not accepted by the demo)", concat(ascii("GIF89a"), new Uint8Array(64))],
    ["a ZIP", concat(Uint8Array.of(0x50, 0x4b, 0x03, 0x04), new Uint8Array(64))],
  ])("rejects %s", (_label, bytes) => {
    expectInvalid(bytes);
  });

  it("rejects non-byte input and tiny files", () => {
    expectInvalid("data:image/png;base64,AAAA");
    expectInvalid(null);
    expectInvalid(PNG_SIGNATURE);
  });

  it("rejects files over the size cap before parsing", () => {
    const oversized = new Uint8Array(HOMEPAGE_DEMO_IMAGE_MAX_BYTES + 1);
    oversized.set(PNG_SIGNATURE, 0);
    expectInvalid(oversized, "image_input_too_large");
  });
});

describe("validateHomepageDemoImageInput: dimensions", () => {
  it("reads dimensions from the image header", () => {
    expect(validateHomepageDemoImageInput(png(ihdr(1280, 720), IDAT, IEND))).toMatchObject({
      width: 1280,
      height: 720,
      mimeType: "image/png",
    });
    expect(validateHomepageDemoImageInput(jpeg(sof0(390, 844), JPEG_SOS))).toMatchObject({
      width: 390,
      height: 844,
      mimeType: "image/jpeg",
    });
    expect(validateHomepageDemoImageInput(webp(vp8l(300, 200)))).toMatchObject({
      width: 300,
      height: 200,
      mimeType: "image/webp",
    });
  });

  it.each([
    ["too small", 8, 8],
    ["too wide", 9000, 100],
    ["too many pixels", 8000, 8000],
    ["zero height", 100, 0],
  ])("rejects images that are %s", (_label, width, height) => {
    expectInvalid(png(ihdr(width, height), IDAT, IEND));
  });
});

describe("validateHomepageDemoImageInput: PNG structure and metadata", () => {
  it("removes text and EXIF chunks and keeps the image data", () => {
    const input = png(
      ihdr(64, 64),
      pngChunk("tEXt", ascii("Author\0Jane Client, 12 Secret Street")),
      pngChunk("iTXt", ascii("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>")),
      pngChunk("eXIf", ascii("MM\0*GPSLatitude")),
      pngChunk("tIME", Uint8Array.of(7, 234, 12, 13, 10, 0, 0)),
      IDAT,
      IEND
    );

    const result = validateHomepageDemoImageInput(input);

    expect(contains(result.bytes, "Secret Street")).toBe(false);
    expect(contains(result.bytes, "xmpmeta")).toBe(false);
    expect(contains(result.bytes, "GPSLatitude")).toBe(false);
    expect(contains(result.bytes, "tIME")).toBe(false);
    expect(Buffer.from(result.bytes)).toEqual(Buffer.from(png(ihdr(64, 64), IDAT, IEND)));
  });

  it("drops anything after IEND", () => {
    const result = validateHomepageDemoImageInput(
      concat(png(ihdr(64, 64), IDAT, IEND), ascii("PK\u0003\u0004appended archive"))
    );

    expect(contains(result.bytes, "appended archive")).toBe(false);
  });

  it.each([
    ["IHDR is not first", png(IDAT, ihdr(64, 64), IEND)],
    ["there is no image data", png(ihdr(64, 64), IEND)],
    ["there is no IEND", png(ihdr(64, 64), IDAT)],
    ["IHDR appears twice", png(ihdr(64, 64), ihdr(64, 64), IDAT, IEND)],
    ["it is an animated PNG", png(ihdr(64, 64), pngChunk("acTL", new Uint8Array(8)), IDAT, IEND)],
    [
      "a chunk length runs past the end",
      concat(PNG_SIGNATURE, ihdr(64, 64), u32be(0xffff), ascii("IDAT"), new Uint8Array(8)),
    ],
  ])("rejects a PNG when %s", (_label, bytes) => {
    expectInvalid(bytes);
  });
});

describe("validateHomepageDemoImageInput: JPEG structure and metadata", () => {
  it("removes EXIF, XMP and comment segments and keeps JFIF and the scan", () => {
    const jfif = jpegSegment(0xe0, concat(ascii("JFIF\0"), Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 0, 0)));
    const input = jpeg(
      jfif,
      jpegSegment(0xe1, concat(ascii("Exif\0\0"), ascii("GPS 32.0853N 34.7818E"))),
      jpegSegment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>")),
      jpegSegment(0xed, ascii("Photoshop 3.0\0IPTC caption")),
      jpegSegment(0xfe, ascii("Shot on a client phone")),
      sof0(640, 480),
      JPEG_SOS
    );

    const result = validateHomepageDemoImageInput(input);

    expect(contains(result.bytes, "Exif")).toBe(false);
    expect(contains(result.bytes, "GPS")).toBe(false);
    expect(contains(result.bytes, "xmpmeta")).toBe(false);
    expect(contains(result.bytes, "IPTC")).toBe(false);
    expect(contains(result.bytes, "client phone")).toBe(false);
    expect(Buffer.from(result.bytes)).toEqual(Buffer.from(jpeg(jfif, sof0(640, 480), JPEG_SOS)));
  });

  it.each([
    ["the scan starts before a frame header", jpeg(JPEG_SOS)],
    ["there are two frame headers", jpeg(sof0(64, 64), sof0(64, 64), JPEG_SOS)],
    ["it ends before any scan", jpeg(sof0(64, 64), Uint8Array.of(0xff, 0xd9))],
    ["a segment length runs past the end", jpeg(Uint8Array.of(0xff, 0xe1, 0xff, 0xff), new Uint8Array(40))],
    ["it has no marker where one is expected", jpeg(new Uint8Array(40))],
  ])("rejects a JPEG when %s", (_label, bytes) => {
    expectInvalid(bytes);
  });
});

describe("validateHomepageDemoImageInput: WebP structure and metadata", () => {
  it("removes EXIF and XMP chunks, clears their flags and fixes the RIFF size", () => {
    const input = webp(
      vp8x(0x08 | 0x04, 320, 240),
      vp8l(320, 240),
      riffChunk("EXIF", ascii("MM\0*GPSLatitude 32.0853")),
      riffChunk("XMP ", ascii("<x:xmpmeta>client</x:xmpmeta>"))
    );

    const result = validateHomepageDemoImageInput(input);

    expect(result).toMatchObject({ width: 320, height: 240, format: "webp" });
    expect(contains(result.bytes, "GPSLatitude")).toBe(false);
    expect(contains(result.bytes, "xmpmeta")).toBe(false);
    expect(Buffer.from(result.bytes)).toEqual(Buffer.from(webp(vp8x(0, 320, 240), vp8l(320, 240))));
    expect(result.bytes[20]).toBe(0);
    expect(Buffer.from(result.bytes).readUInt32LE(4)).toBe(result.bytes.byteLength - 8);
  });

  it.each([
    ["it is animated (VP8X flag)", webp(vp8x(0x02, 64, 64), vp8l(64, 64))],
    ["it has an ANIM chunk", webp(vp8x(0, 64, 64), riffChunk("ANIM", new Uint8Array(6)), vp8l(64, 64))],
    ["it has no image chunk", webp(vp8x(0, 64, 64), riffChunk("ICCP", new Uint8Array(16)))],
    ["it has two image chunks", webp(vp8l(64, 64), vp8l(64, 64))],
    ["the first chunk is not an image or VP8X", webp(riffChunk("ICCP", new Uint8Array(16)), vp8l(64, 64))],
    [
      "the RIFF size is larger than the file",
      concat(ascii("RIFF"), u32le(0xffff), ascii("WEBP"), vp8l(64, 64)),
    ],
  ])("rejects a WebP when %s", (_label, bytes) => {
    expectInvalid(bytes);
  });
});

describe("toHomepageDemoImageDataUrl", () => {
  it("encodes the sanitized bytes with the detected type", () => {
    const image = validateHomepageDemoImageInput(png(ihdr(32, 32), IDAT, IEND));
    const dataUrl = toHomepageDemoImageDataUrl(image);

    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(Buffer.from(dataUrl.split(",")[1]!, "base64")).toEqual(Buffer.from(image.bytes));
  });
});
