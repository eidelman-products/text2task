import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getUserMock = vi.fn();
const createServerClientMock = vi.fn();
const extractProjectFromTextMock = vi.fn();
const scheduleExtractAnalyticsMock = vi.fn();
const quotaRpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: quotaRpc } }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      getAll: () => [],
      set: vi.fn(),
    }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => createServerClientMock(...args),
}));

vi.mock("@/lib/extraction/text-extraction.server", () => ({
  TextExtractionError: class TextExtractionError extends Error {
    code: string;

    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
  extractProjectFromText: (...args: unknown[]) =>
    extractProjectFromTextMock(...args),
}));

vi.mock("@/lib/analytics/seo-funnel-events.server", () => ({
  scheduleFirstExtractAnalytics: (
    ...args: unknown[]
  ) => scheduleExtractAnalyticsMock(...args),
}));

const { POST } = await import("./route");

const USER_ID = "11111111-1111-4111-8111-111111111111";

function buildRequest(body: unknown = { input: "Build the proposal" }) {
  return new NextRequest("http://localhost/api/extract", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function queueQuota(firstExtract: boolean) {
  quotaRpc.mockReset().mockImplementation(async (rpc: string) => rpc === "reserve_ai_action"
    ? { data: { status: "admitted", id: "22222222-2222-4222-8222-222222222222" }, error: null }
    : { data: { status: "confirmed", plan: "free", extract_count: 4, first_extract: firstExtract }, error: null });
}

beforeEach(() => {
  process.env.OPENAI_API_KEY = "test-key";
  getUserMock
    .mockReset()
    .mockResolvedValue({ data: { user: { id: USER_ID, email: "user@example.com" } }, error: null });
  createServerClientMock.mockReset().mockReturnValue({
    auth: { getUser: getUserMock },
  });
  extractProjectFromTextMock.mockReset().mockResolvedValue({
    tasks: [{ title: "Task" }],
    project: { title: "Project" },
  });
  scheduleExtractAnalyticsMock.mockReset();
  queueQuota(true);
});

describe("POST /api/extract - SEO funnel measurement", () => {
  it("schedules first_extract_created analytics only after a successful extraction response path", async () => {
    const request = buildRequest();
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(scheduleExtractAnalyticsMock).toHaveBeenCalledWith({
      request,
      userId: USER_ID,
      firstExtract: true,
      source: "text",
    });
  });

  it("passes the persisted successful_extract_count so repeat extracts do not become first_extract_created", async () => {
    queueQuota(false);

    const request = buildRequest();
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(scheduleExtractAnalyticsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        firstExtract: false,
      })
    );
  });

  it("does not schedule analytics for unauthorized or invalid extraction requests", async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null }, error: null });

    const unauthorized = await POST(buildRequest());
    const invalid = await POST(buildRequest({ input: "" }));

    expect(unauthorized.status).toBe(401);
    expect(invalid.status).toBe(400);
    expect(scheduleExtractAnalyticsMock).not.toHaveBeenCalled();
  });

  it("does not schedule analytics when extraction fails", async () => {
    extractProjectFromTextMock.mockRejectedValueOnce(new Error("model failed"));

    const response = await POST(buildRequest());

    expect(response.status).toBe(500);
    expect(scheduleExtractAnalyticsMock).not.toHaveBeenCalled();
  });

  it("keeps a successful text extraction successful when analytics scheduling fails", async () => {
    scheduleExtractAnalyticsMock.mockImplementationOnce(() => {
      throw new Error("analytics unavailable");
    });

    const response = await POST(buildRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
  });
});
