import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_IMAGE_SIZE_BYTES, ProjectUpdateImageError } from "@/lib/project-updates/project-update-image.server";
import { POST } from "./route";
import { POST as analyzeText } from "../analyze/route";

const { getUser, loadContext, extractImage, analyze } = vi.hoisted(() => ({
  getUser: vi.fn(),
  loadContext: vi.fn(),
  extractImage: vi.fn(),
  analyze: vi.fn(),
}));

const quotaRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: quotaRpc } }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser } }),
}));

vi.mock("@/lib/project-updates/project-update-context.server", () => ({
  loadProjectUpdateContext: loadContext,
}));

vi.mock("@/lib/openai", () => ({}));

vi.mock("@/lib/project-updates/project-update-image.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-updates/project-update-image.server")>()),
  extractProjectUpdateImageInstructions: extractImage,
}));

vi.mock("@/lib/project-updates/v2/project-update-v2-analyzer.server", () => ({
  analyzeProjectUpdateV2: analyze,
}));

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const SUCCESS = {
  ok: true,
  update: { id: "33333333-3333-4333-8333-333333333333" },
  items: [],
  timelineEvent: null,
  analysis: { headline: "Screenshot analyzed" },
};
const GENERIC_ERROR = {
  ok: false,
  code: "PROJECT_UPDATE_ANALYSIS_FAILED",
  error: "Could not analyze the project update image.",
};

function imageFile(contents = "image fixture", type = "image/png") {
  return new File([contents], "update.png", { type });
}

function imageForm(projectId = PROJECT_ID, file = imageFile()) {
  const form = new FormData();
  form.set("projectId", projectId);
  form.set("image", file);
  return form;
}

function requestFor(form = imageForm(), contentLength?: number) {
  return new NextRequest("http://localhost/api/project-updates/analyze-image", {
    method: "POST",
    body: form,
    headers: contentLength === undefined
      ? undefined
      : { "content-length": String(contentLength) },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  quotaRpc.mockImplementation(async (rpc: string) => rpc === "reserve_ai_action"
    ? { data: { status: "admitted", id: "22222222-2222-4222-8222-222222222222" }, error: null }
    : { data: { status: "confirmed", plan: "free", extract_count: 1, first_extract: false }, error: null });
  getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  loadContext.mockResolvedValue({ ok: true, userId: USER_ID });
  extractImage.mockResolvedValue({
    rawInput: "  Add a review section.  ",
    extraction: { rawTranscription: "Untrimmed transcription" },
  });
  analyze.mockResolvedValue({ status: 200, response: SUCCESS });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/project-updates/analyze-image", () => {
  it("authenticates before inspecting size or reading multipart data", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const request = requestFor(imageForm(), MAX_IMAGE_SIZE_BYTES * 2);
    const formData = vi.spyOn(request, "formData");

    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(formData).not.toHaveBeenCalled();
    expect(loadContext).not.toHaveBeenCalled();
    expect(extractImage).not.toHaveBeenCalled();
  });

  it("rejects an oversized Content-Length before reading multipart data", async () => {
    const request = requestFor(imageForm(), MAX_IMAGE_SIZE_BYTES + 64 * 1024 + 1);
    const formData = vi.spyOn(request, "formData");

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(getUser).toHaveBeenCalledOnce();
    expect(formData).not.toHaveBeenCalled();
    expect(loadContext).not.toHaveBeenCalled();
    expect(extractImage).not.toHaveBeenCalled();
  });

  it.each([
    ["missing projectId", () => {
      const form = imageForm();
      form.delete("projectId");
      return form;
    }],
    ["invalid image type", () => imageForm(PROJECT_ID, imageFile("fixture", "text/plain"))],
    ["empty file", () => imageForm(PROJECT_ID, imageFile(""))],
  ])("rejects %s before checking ownership or extracting", async (_label, makeForm) => {
    const response = await POST(requestFor(makeForm()));

    expect(response.status).toBe(400);
    expect(loadContext).not.toHaveBeenCalled();
    expect(extractImage).not.toHaveBeenCalled();
  });

  it("enforces the existing file size limit when Content-Length is absent", async () => {
    const largeImage = new File(
      [new Uint8Array(MAX_IMAGE_SIZE_BYTES + 1)],
      "update.png",
      { type: "image/png" }
    );
    const response = await POST(requestFor(imageForm(PROJECT_ID, largeImage)));

    expect(response.status).toBe(413);
    expect(loadContext).not.toHaveBeenCalled();
    expect(extractImage).not.toHaveBeenCalled();
  });

  it.each(["foreign", "deleted", "missing"])("returns the same 404 for a %s project", async (state) => {
    loadContext.mockResolvedValue({ ok: false, status: 404, error: `Internal ${state} lookup` });

    const response = await POST(requestFor());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "PROJECT_NOT_FOUND", error: "Project not found." });
    expect(loadContext).toHaveBeenCalledExactlyOnceWith(PROJECT_ID);
    expect(extractImage).not.toHaveBeenCalled();
  });

  it("authenticates, validates, and checks ownership before extracting a valid image once", async () => {
    const request = requestFor(imageForm(` ${PROJECT_ID} `));
    const formData = vi.spyOn(request, "formData");

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(SUCCESS);
    expect(getUser).toHaveBeenCalledBefore(formData);
    expect(formData).toHaveBeenCalledBefore(loadContext);
    expect(loadContext).toHaveBeenCalledBefore(extractImage);
    const provider = expect.objectContaining({
      signal: expect.any(AbortSignal),
      recordUsage: expect.any(Function),
    });
    expect(extractImage).toHaveBeenCalledExactlyOnceWith(expect.any(File), provider);
    expect(extractImage).toHaveBeenCalledBefore(analyze);
    expect(analyze).toHaveBeenCalledExactlyOnceWith({
      projectId: PROJECT_ID,
      rawInput: "Add a review section.",
      sourceType: "image",
    }, {
      context: { ok: true, userId: USER_ID },
      evidenceInput: "Untrimmed transcription",
      timeZone: undefined,
      provider,
    });
  });

  it.each([
    new Error("Internal provider message"),
    new ProjectUpdateImageError("Internal image parser message", 502),
  ])("uses a generic response and a safe log category for extraction failures", async (error) => {
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    extractImage.mockRejectedValue(error);

    const response = await POST(requestFor());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual(GENERIC_ERROR);
    expect(logError).toHaveBeenCalledExactlyOnceWith("project_update_image_extraction_failed");
    expect(extractImage).toHaveBeenCalledOnce();
    expect(analyze).not.toHaveBeenCalled();
  });

  it("redacts downstream analyzer errors and details", async () => {
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    analyze.mockResolvedValue({
      status: 502,
      response: { ok: false, error: "Internal analyzer message", details: "Private details" },
    });

    const response = await POST(requestFor());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual(GENERIC_ERROR);
    expect(logError).toHaveBeenCalledExactlyOnceWith("project_update_image_analysis_failed");
    expect(extractImage).toHaveBeenCalledOnce();
  });
});

it("redacts provider errors and response details from text analysis", async () => {
  const privateContent = "https://internal.example.test/account?token=test-secret";
  analyze.mockResolvedValue({
    status: 502, response: { ok: false, error: privateContent, details: { privateContent } },
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await analyzeText(new NextRequest("http://localhost/api/project-updates/analyze", {
    method: "POST",
    body: JSON.stringify({ projectId: PROJECT_ID, rawInput: privateContent }),
  }));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({
    ok: false, code: "PROJECT_UPDATE_ANALYSIS_FAILED", error: "Could not analyze the project update.",
  });
  expect(log).toHaveBeenCalledExactlyOnceWith("project_update_text_analysis_failed", { status: 502 });
});
