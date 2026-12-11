import { beforeEach, describe, expect, it, vi } from "vitest";

const { getUserMock, updateUserMock, originMock } = vi.hoisted(() => ({
  getUserMock: vi.fn(),
  updateUserMock: vi.fn(),
  originMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: getUserMock, updateUser: updateUserMock } })),
}));
vi.mock("@/lib/http/app-origin.server", () => ({ hasAllowedAppOrigin: originMock }));

import { POST } from "./route";

function post(body: unknown, origin = "https://www.text2task.com") {
  return POST(new Request("https://www.text2task.com/api/account/business-name", {
    method: "POST",
    headers: { "Content-Type": "application/json", origin },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

describe("POST /api/account/business-name", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    originMock.mockReturnValue(true);
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1", user_metadata: {} } }, error: null });
    updateUserMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      data: { user: { id: "user-1", user_metadata: { full_name: "Alex Rivera", ...data } } }, error: null,
    }));
  });

  it("rejects cross-site requests before reading the session", async () => {
    originMock.mockReturnValue(false);
    const response = await post({ businessName: "Studio" }, "https://evil.example");
    expect(response.status).toBe(403);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: null });
    expect((await post({ businessName: "Studio" })).status).toBe(401);
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("saves the sanitized name as the account business name", async () => {
    const response = await post({ businessName: "  Studio\u0000 North‮ \n" });
    expect(updateUserMock).toHaveBeenCalledExactlyOnceWith({ data: { business_name: "Studio North" } });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ businessName: "Studio North", shareName: "Studio North" });
  });

  it("caps the name at 120 characters", async () => {
    await post({ businessName: "x".repeat(400) });
    expect(updateUserMock.mock.calls[0][0].data.business_name).toHaveLength(120);
  });

  it("clears the business name so share links fall back to the account name", async () => {
    const response = await post({ businessName: "   " });
    expect(updateUserMock).toHaveBeenCalledExactlyOnceWith({ data: { business_name: null } });
    expect(await response.json()).toEqual({ businessName: null, shareName: "Alex Rivera" });
  });

  it.each([
    ["a missing field", {}],
    ["a non-string", { businessName: 42 }],
    ["extra fields", { businessName: "Studio", share_owner_display_name: "x" }],
    ["invalid JSON", "{"],
  ])("rejects %s without touching Auth", async (_, body) => {
    expect((await post(body)).status).toBe(400);
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("returns a generic error when Auth refuses the update", async () => {
    updateUserMock.mockResolvedValue({ data: { user: null }, error: new Error("boom Studio") });
    const response = await post({ businessName: "Studio" });
    expect(response.status).toBe(502);
    expect(JSON.stringify(await response.json())).not.toContain("boom");
  });
});
