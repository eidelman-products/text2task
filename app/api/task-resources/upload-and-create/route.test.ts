import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

const PROJECT_ID = "550e8400-e29b-41d4-a716-446655440001";
const USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const PNG = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ9sAAAAASUVORK5CYII=",
  "base64",
));

const { from, upload, insert, remove } = vi.hoisted(() => ({
  from: vi.fn(), upload: vi.fn(), insert: vi.fn(), remove: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from,
    storage: { from: () => ({ upload, remove }) },
  }),
}));

function request(file: File) {
  const form = new FormData();
  form.set("file", file);
  form.set("project_id", PROJECT_ID);
  return new NextRequest("http://localhost/api/task-resources/upload-and-create", {
    method: "POST",
    body: form,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  from.mockImplementation((table: string) => {
    if (table === "task_resources") return { insert };
    return { select: () => ({
      eq: vi.fn().mockReturnThis(),
      maybeSingle: async () => ({ data: { id: PROJECT_ID }, error: null }),
    }) };
  });
  upload.mockImplementation(async (path: string) => ({ data: { path }, error: null }));
  insert.mockImplementation((input: object) => ({
    select: () => ({ single: async () => ({ data: input, error: null }) }),
  }));
  remove.mockResolvedValue({ error: null });
});

afterEach(() => vi.restoreAllMocks());

describe("resource uploads", () => {
  it.each([
    [new File([PNG], "image.png", { type: "image/png" }), "image/png"],
    [new File(["%PDF-1.7\n%%EOF\n"], "test.pdf", { type: "application/pdf" }), "application/pdf"],
    [new File([Uint8Array.of(255, 216, 255, 224)], "photo.jpg", { type: "image/jpg" }), "image/jpeg"],
    [new File(["Title,Status\nReview,Done\n"], "tasks.csv", { type: "text/csv" }), "text/csv"],
  ])("stores the detected MIME type for %s", async (file, detectedMime) => {
    const response = await POST(request(file));
    expect(response.status).toBe(200);
    expect(upload).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.any(ArrayBuffer), {
      upsert: false, contentType: detectedMime,
    });
    expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mime_type: detectedMime }));
  });

  it.each([
    new File(["<!doctype html><html>example</html>"], "page.png", { type: "image/png" }),
    new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "shape.png", { type: "image/png" }),
    new File([PNG], "image.pdf", { type: "application/pdf" }),
    new File([PNG], "image.html", { type: "image/png" }),
    new File(["<html>example</html>"], "page.txt", { type: "text/plain" }),
  ])("rejects a mislabeled file before writing to Storage", async (file) => {
    const response = await POST(request(file));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "FILE_TYPE_MISMATCH" });
    expect(upload).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("redacts provider details and retries storage rollback on a row failure", async () => {
    const providerError = { message: "https://internal.example.test/test-file?token=test-secret" };
    insert.mockReturnValue({ select: () => ({ single: async () => ({ data: null, error: providerError }) }) });
    remove.mockResolvedValueOnce({ error: providerError });

    const response = await POST(request(new File([PNG], "image.png", { type: "image/png" })));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      code: "RESOURCE_CREATE_FAILED", error: "Could not save the uploaded file. Please try again.",
    });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledExactlyOnceWith("task_resource_upload_metadata_failed");
  });
});
