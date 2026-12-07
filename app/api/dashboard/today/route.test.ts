import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const userId = "owner-1";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), from: vi.fn(), share: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mocks.auth }, from: mocks.from }),
}));
vi.mock("@/lib/share/share-availability.server", () => ({ isClientShareEnabled: mocks.share }));

const projects = Array.from({ length: 1101 }, (_, id) => ({
  id: `project-${id}`, title: "Project", client_id: null, client_name: "", status: "New",
  is_archived: false, amount: null, amount_value: null, currency_code: null,
  deadline_date: null, deadline_text: null, created_at: "2026-12-07T00:00:00Z",
}));

function table(data: unknown[], count?: number) {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(async (from: number, to: number) => ({ data: data.slice(from, to + 1), error: null })),
    limit: vi.fn(async (limit: number) => ({ data: data.slice(0, limit), count, error: null })),
  };
  return query;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ data: { user: { id: userId } }, error: null });
});

describe("GET /api/dashboard/today", () => {
  it("loads the full owned project inventory with deterministic paging and only new client-authored messages", async () => {
    const inventory = table(projects);
    const messages = table([{
      id: "message-1", project_id: "project-0", author_display_name: "Dana", body: "Reviewed",
      created_at: "2026-12-07T00:00:00Z", projects: { id: "project-0" },
    }], 7);
    mocks.share.mockReturnValue(true);
    mocks.from.mockImplementation((name) => name === "projects" ? inventory : name === "share_messages" ? messages : table([]));
    const response = await GET();
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.projects.map(({ id }: { id: string }) => id)).toEqual(projects.map(({ id }) => id));
    expect(inventory.order.mock.calls.map(([field]) => field)).toEqual(["created_at", "id"]);
    expect(inventory.range.mock.calls.map(([offset]) => offset)).toEqual([0, 500, 1000, 1101]);
    expect(messages.eq.mock.calls).toEqual([["user_id", userId], ["author_type", "client"], ["status", "new"]]);
    expect(messages.is).toHaveBeenCalledWith("projects.deleted_at", null);
    expect(data.messages).toMatchObject({ count: 7, items: [{ id: "message-1" }] });
    expect(data.messages.items[0]).not.toHaveProperty("projects");
  });

  it("does not read messages when Client Share is off", async () => {
    mocks.from.mockReturnValue(table([]));
    const response = await GET();
    expect((await response.json()).messages).toEqual({ count: 0, items: [] });
    expect(mocks.from).not.toHaveBeenCalledWith("share_messages");
  });

  it("does not query owner data when unauthenticated", async () => {
    mocks.auth.mockResolvedValue({ data: { user: null }, error: null });
    expect((await GET()).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
