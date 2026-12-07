import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getUser = vi.fn();
const from = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser }, from }) }));

const { POST } = await import("./route");
const projectId = "22222222-2222-4222-8222-222222222222";
const userId = "11111111-1111-4111-8111-111111111111";
const existing = { id: projectId, user_id: userId, amount: "4800 ILS", amount_value: 4800, currency_code: "ILS" };
const nextBudget = { field: "amount", value: "150", budget: { currencyCode: "USD", expected: {
  amount: "4800 ILS", amountValue: 4800, currencyCode: "ILS",
} } };

function request(payload = nextBudget) {
  return new NextRequest("http://localhost/api/projects/update", {
    method: "POST",
    body: JSON.stringify({ projectId, ...payload }),
  });
}

function builder(data: unknown, error: object | null = null) {
  return {
    select: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data, error }),
  };
}

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: userId } }, error: null });
  from.mockReset();
});

describe("project budget updates", () => {
  it("matches the owner and reviewed budget in the write and saves the explicit currency", async () => {
    const lookup = builder(existing);
    const saved = { ...existing, amount: "150 USD", amount_value: 150, currency_code: "USD" };
    const write = builder(saved);
    from.mockReturnValueOnce(lookup).mockReturnValueOnce(write).mockReturnValueOnce(builder(saved));
    expect((await POST(request())).status).toBe(200);
    expect(lookup.eq).toHaveBeenCalledWith("user_id", userId);
    expect(write.eq).toHaveBeenCalledWith("user_id", userId);
    expect(write.is).toHaveBeenCalledWith("deleted_at", null);
    expect(write.eq).toHaveBeenCalledWith("amount", "4800 ILS");
    expect(write.eq).toHaveBeenCalledWith("amount_value", 4800);
    expect(write.eq).toHaveBeenCalledWith("currency_code", "ILS");
    expect(write.update).toHaveBeenCalledWith({ amount: "150 USD", amount_value: 150, currency_code: "USD" });
  });

  it("refuses a stale editor before writing and treats a concurrent write as a conflict", async () => {
    from.mockReturnValueOnce(builder({ ...existing, amount_value: 5000 }));
    expect((await POST(request())).status).toBe(409);
    expect(from).toHaveBeenCalledTimes(1);
    from.mockReturnValueOnce(builder(existing)).mockReturnValueOnce(builder(null, { code: "PGRST116" }));
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "STALE_PROJECT_BUDGET" });
  });

  it("does not write updates for projects outside the owner's lookup", async () => {
    const lookup = builder(null, { code: "PGRST116" });
    from.mockReturnValueOnce(lookup);
    expect((await POST(request())).status).toBe(404);
    expect(lookup.eq).toHaveBeenCalledWith("id", projectId);
    expect(lookup.eq).toHaveBeenCalledWith("user_id", userId);
    expect(lookup.is).toHaveBeenCalledWith("deleted_at", null);
    expect(from).toHaveBeenCalledTimes(1);
    expect(lookup.update).not.toHaveBeenCalled();
  });
});
