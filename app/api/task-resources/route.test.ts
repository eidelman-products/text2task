import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH, POST } from "./route";

const USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const PROJECT_ID = "550e8400-e29b-41d4-a716-446655440001";
const RESOURCE_ID = "550e8400-e29b-41d4-a716-446655440002";
const OWN_PATH = `${USER_ID}/${PROJECT_ID}/project/file.pdf`;
const FOREIGN_PATH = `550e8400-e29b-41d4-a716-446655440003/${PROJECT_ID}/project/file.pdf`;

const from = vi.fn();
const insert = vi.fn();
const update = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from,
  }),
}));

function request(method: "POST" | "PATCH", body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/task-resources", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();

  const ownedProject = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { id: PROJECT_ID }, error: null }),
  };
  const ownedResource = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { storage_path: OWN_PATH }, error: null }),
  };

  from.mockImplementation((table: string) => {
    if (table === "projects") return { select: () => ownedProject };
    if (table === "task_resources") return { insert, update, select: () => ownedResource };
    throw new Error(`Unexpected task resources test table: ${table}`);
  });

  insert.mockImplementation((input: Record<string, unknown>) => ({
    select: () => ({
      single: async () => ({ data: { id: RESOURCE_ID, ...input }, error: null }),
    }),
  }));

  update.mockImplementation((input: Record<string, unknown>) => ({
    eq: vi.fn().mockReturnThis(),
    select: () => ({
      single: async () => ({ data: { id: RESOURCE_ID, storage_path: OWN_PATH, ...input }, error: null }),
    }),
  }));
});

describe("POST /api/task-resources", () => {
  it.each([FOREIGN_PATH, OWN_PATH, ""])("rejects the caller-supplied path %s", async (storage_path) => {
    const response = await POST(request("POST", {
      project_id: PROJECT_ID,
      resource_type: "file",
      title: "Document",
      storage_path,
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Invalid resource payload",
      details: { fieldErrors: { storage_path: [expect.any(String)] } },
    });
    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    { resource_type: "link", url: "https://example.com/brief" },
    { resource_type: "note", notes: "Client handoff", storage_path: null },
  ])("creates a $resource_type resource", async (input) => {
    const response = await POST(request("POST", { project_id: PROJECT_ID, ...input }));

    expect(response.status).toBe(200);
    const fields = { ...input, user_id: USER_ID, project_id: PROJECT_ID, storage_path: null };
    expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(fields));
    expect(await response.json()).toMatchObject({ resource: { id: RESOURCE_ID, ...fields } });
  });
});

describe("PATCH /api/task-resources", () => {
  it("keeps the stored path when updating resource metadata", async () => {
    const response = await PATCH(request("PATCH", {
      resource_id: RESOURCE_ID,
      title: "Updated document",
      storage_path: FOREIGN_PATH,
    }));

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledExactlyOnceWith({ title: "Updated document" });
    expect(await response.json()).toEqual({
      resource: { id: RESOURCE_ID, title: "Updated document", storage_path: OWN_PATH },
    });
  });
});
