import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, PATCH, POST } from "./route";

const USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const PROJECT_ID = "550e8400-e29b-41d4-a716-446655440001";
const RESOURCE_ID = "550e8400-e29b-41d4-a716-446655440002";
const OWN_PATH = `${USER_ID}/${PROJECT_ID}/project/file.pdf`;
const FOREIGN_PATH = `550e8400-e29b-41d4-a716-446655440003/${PROJECT_ID}/project/file.pdf`;

const from = vi.fn();
const insert = vi.fn();
const update = vi.fn();
const remove = vi.fn();
const deleteRow = vi.fn();
const resourceLookup = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from,
    storage: { from: () => ({ remove }) },
  }),
}));

function request(method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>) {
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
  resourceLookup.mockResolvedValue({ data: { storage_path: OWN_PATH }, error: null });
  const ownedResource = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: resourceLookup,
  };

  from.mockImplementation((table: string) => {
    if (table === "projects") return { select: () => ownedProject };
    if (table === "task_resources") return { insert, update, delete: deleteRow, select: () => ownedResource };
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

it("loads every owner-scoped resource page with a stable order", async () => {
  const resources = Array.from({ length: 1101 }, (_, id) => ({ id: `r${id}` }));
  const chain = {
    eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn(async (from: number, to: number) => ({ data: resources.slice(from, to + 1), error: null })),
  };
  from.mockReturnValue({ select: () => chain });
  const response = await GET(new NextRequest(`http://localhost/api/task-resources?project_id=${PROJECT_ID}`));
  expect(await response.json()).toEqual({ resources });
  expect(chain.eq.mock.calls).toEqual([["user_id", USER_ID], ["project_id", PROJECT_ID]]);
  expect(chain.order.mock.calls.map(([column]) => column)).toEqual(["created_at", "id"]);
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

describe("DELETE /api/task-resources", () => {
  const providerError = { message: "https://private-storage.example.test/object?token=test-secret" };

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    remove.mockResolvedValue({ error: null });
    deleteRow.mockImplementation(() => ({
      eq: vi.fn().mockReturnValueOnce({ eq: async () => ({ error: null }) }),
    }));
  });

  afterEach(() => vi.restoreAllMocks());

  const deleteResource = () => DELETE(request("DELETE", { resource_id: RESOURCE_ID }));

  it("retries a Storage failure before deleting the row", async () => {
    remove.mockRejectedValueOnce(providerError);
    expect((await deleteResource()).status).toBe(200);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenLastCalledWith([OWN_PATH]);
    expect(remove).toHaveBeenCalledBefore(deleteRow);
    expect(deleteRow).toHaveBeenCalledOnce();
  });

  it("leaves the row available for retry if Storage remains unavailable", async () => {
    remove.mockResolvedValue({ error: providerError });
    const response = await deleteResource();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "RESOURCE_STORAGE_DELETE_FAILED", error: "Could not delete this file. Please try again.",
    });
    expect(remove).toHaveBeenCalledTimes(3);
    expect(deleteRow).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledExactlyOnceWith("task_resource_storage_delete_failed", { resourceId: RESOURCE_ID });
  });

  it("retries a row failure after Storage confirms removal", async () => {
    deleteRow.mockImplementationOnce(() => ({
      eq: () => ({ eq: async () => ({ error: providerError }) }),
    }));
    expect((await deleteResource()).status).toBe(200);
    expect(remove).toHaveBeenCalledOnce();
    expect(deleteRow).toHaveBeenCalledTimes(2);
  });

  it("deletes a resource with no file without invoking Storage", async () => {
    resourceLookup.mockResolvedValue({ data: { storage_path: null }, error: null });
    expect((await deleteResource()).status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
    expect(deleteRow).toHaveBeenCalledOnce();
  });
});
