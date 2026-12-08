import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as extractText } from "./extract/route";
import { POST as extractImage } from "./extract-image/route";
import { POST as analyzeText } from "./project-updates/analyze/route";
import { POST as analyzeImage } from "./project-updates/analyze-image/route";
import { POST as analyzeShare } from "./share-links/[id]/messages/[messageId]/analyze/route";
import { POST as suggestTask } from "./tasks/suggest/route";
import { POST as suggestBatch } from "./tasks/suggest-batch/route";
import { ImageExtractionError } from "@/lib/extraction/image-extraction.server";
import { TextExtractionError } from "@/lib/extraction/text-extraction.server";
import { AI_TIMING_MS } from "@/lib/ai/quota-config.server";
import type { AiProviderContext, AiProviderUsage } from "@/lib/ai/provider-usage.server";
import { EXTRACTION_STREAM, readExtractionResponse, type ReportExtractionStep } from "@/lib/extraction/extraction-progress";

const mocks = vi.hoisted(() => {
  const config: { monthly: number | null } = { monthly: 300 };
  return {
  config,
  rpc: vi.fn(),
  extractText: vi.fn(),
  extractImage: vi.fn(),
  analyze: vi.fn(),
  ocr: vi.fn(),
  facts: vi.fn(),
  chat: vi.fn(),
  context: vi.fn(),
  loadShare: vi.fn(),
  createShareAudit: vi.fn(),
  markFailed: vi.fn(),
  };
});

vi.mock("@/lib/ai/quota-config.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/quota-config.server")>();
  return {
    ...actual,
    AI_QUOTA_LIMITS: {
      ...actual.AI_QUOTA_LIMITS,
      get proMonthly() { return mocks.config.monthly; },
    },
  };
});

vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID, email: "test@example.invalid" } } }) },
    from: () => {
      const query = {
        select: () => query,
        delete: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/openai", () => ({ openai: { chat: { completions: { create: mocks.chat } } } }));
vi.mock("@/lib/extraction/text-extraction.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/extraction/text-extraction.server")>()),
  extractProjectFromText: mocks.extractText,
}));
vi.mock("@/lib/extraction/image-extraction.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/extraction/image-extraction.server")>()),
  extractProjectFromImage: mocks.extractImage,
}));
vi.mock("@/lib/analytics/seo-funnel-events.server", () => ({
  scheduleFirstExtractAnalytics: vi.fn(),
}));
vi.mock("@/lib/project-updates/project-update-context.server", () => ({
  loadProjectUpdateContext: mocks.context,
}));
vi.mock("@/lib/project-updates/project-update-image.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-updates/project-update-image.server")>()),
  extractProjectUpdateImageInstructions: mocks.ocr,
}));
vi.mock("@/lib/project-updates/v2/project-update-v2-analyzer.server", () => ({
  analyzeProjectUpdateV2: mocks.analyze,
}));
vi.mock("@/lib/project-updates/v2/project-update-facts.server", () => ({
  extractProjectUpdateFacts: mocks.facts,
}));
vi.mock("@/lib/project-updates/v2/project-update-judge.server", () => ({
  judgeProjectUpdateFacts: () => ({
    summary: { headline: "Analysis", reasoning: "", riskLevel: "low", detectedChanges: [] },
    decisions: [],
  }),
}));
vi.mock("@/lib/project-updates/project-update-audit.server", () => ({
  createProjectUpdateAuditRecord: mocks.createShareAudit,
  createProjectUpdateAuditItems: async () => ({ ok: true, data: [] }),
  markProjectUpdateAsAnalyzed: async () => ({ ok: true, data: { id: UPDATE_ID } }),
  markProjectUpdateAsFailed: mocks.markFailed,
}));
vi.mock("@/lib/share/share-messages-repository.server", () => ({
  loadShareMessageForConversion: mocks.loadShare,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const UPDATE_ID = "33333333-3333-4333-8333-333333333333";
const LINK_ID = "44444444-4444-4444-8444-444444444444";
const MESSAGE_ID = "55555555-5555-4555-8555-555555555555";

function json(path: string, body: unknown, key: string) {
  return request(path, JSON.stringify(body), key);
}

function request(path: string, body: BodyInit, key: string) {
  return new NextRequest("http://localhost/api/" + path, {
    method: "POST",
    body,
    headers: { "Idempotency-Key": key },
  });
}

function imageForm() {
  const form = new FormData();
  form.set("projectId", PROJECT_ID);
  form.set("image", new File(["fixture"], "fixture.png", { type: "image/png" }));
  return form;
}

const batchInput = { tasks: [{ previewId: "first" }, { previewId: "second" }, { previewId: "third" }] };
const routes = [
  {
    action: "extract_text", provider: mocks.extractText, units: 1,
    send: (key: string) => extractText(json("extract", { input: "Add review." }, key)),
  },
  {
    action: "extract_image", provider: mocks.extractImage, units: 1,
    send: (key: string) => extractImage(request("extract-image", imageForm(), key)),
  },
  {
    action: "analyze_text", provider: mocks.analyze, units: 1,
    send: (key: string) => analyzeText(json("project-updates/analyze", { projectId: PROJECT_ID, rawInput: "Add review." }, key)),
  },
  {
    action: "analyze_image", provider: mocks.ocr, units: 1,
    send: (key: string) => analyzeImage(request("project-updates/analyze-image", imageForm(), key)),
  },
  {
    action: "analyze_share_message", provider: mocks.facts, units: 1,
    send: (key: string) => analyzeShare(json("share-message/analyze", {}, key), {
      params: Promise.resolve({ id: LINK_ID, messageId: MESSAGE_ID }),
    }),
  },
  {
    action: "suggest_task", provider: mocks.chat, units: 1,
    send: (key: string) => suggestTask(json("tasks/suggest", { task_title: "Review" }, key)),
  },
  {
    action: "suggest_batch", provider: mocks.chat, units: 3,
    send: (key: string) => suggestBatch(json("tasks/suggest-batch", batchInput, key)),
  },
];

type Row = {
  id: string;
  key: string;
  action: string;
  units: number;
  day: string;
  expiresAt: number;
  status: "reserved" | "confirmed" | "released" | "expired";
};
type RpcParams = {
  p_user_id: string; p_action: string; p_request_id: string; p_units: number;
  p_free_lifetime_limit: number; p_free_suggestions_daily_limit: number;
  p_pro_daily_limit: number; p_pro_monthly_limit: number | null; p_lease_ms: number;
  p_id: string; p_success: boolean; p_provider_calls: AiProviderUsage[];
};

function suggestion(action: string) {
  return action === "suggest_task" || action === "suggest_batch";
}

function ledger({
  plan = "free", extracts = 0, suggestionsToday = 0, actionsToday = 0, now = Date.now,
}: {
  plan?: "free" | "pro"; extracts?: number; suggestionsToday?: number; actionsToday?: number;
  now?: () => number;
} = {}) {
  const rows: Row[] = [];
  // Each mocked RPC is a single synchronous transition. The migration test
  // independently verifies the SQL lock and statement ordering behind it.
  mocks.rpc.mockImplementation((name: string, args: RpcParams) => {
    const respond = (data: object) => ({ data, error: null });
    expect(args.p_user_id).toBe(USER_ID);
    for (const row of rows) {
      if (row.status === "reserved" && row.expiresAt <= now()) row.status = "expired";
    }
    if (name === "reserve_ai_action") {
      const { p_action: action, p_request_id: key, p_units: units } = args;
      const live = rows.filter((row) => row.status === "reserved" || row.status === "confirmed");
      const duplicate = live.find((row) => row.action === action && row.key === key);
      if (duplicate) return respond({ status: duplicate.status });

      const day = new Date(now()).toISOString().slice(0, 10);
      const today = live.filter((row) => row.day === day);
      let limit = plan === "pro" ? args.p_pro_daily_limit
        : suggestion(action) ? args.p_free_suggestions_daily_limit : args.p_free_lifetime_limit;
      let bucket = plan === "pro" ? "pro_daily" : suggestion(action) ? "free_suggestions_daily" : "free_lifetime";
      let used = plan === "pro"
        ? actionsToday + today.reduce((total, row) => total + row.units, 0)
        : (suggestion(action) ? suggestionsToday : extracts)
          + (suggestion(action) ? today : live).filter((row) => suggestion(row.action) === suggestion(action))
            .reduce((total, row) => total + row.units, 0);
      if (plan === "pro" && used + units <= limit && args.p_pro_monthly_limit !== null) {
        const month = day.slice(0, 7);
        const monthRows = live.filter((row) => row.day.startsWith(month));
        limit = args.p_pro_monthly_limit;
        bucket = "pro_monthly";
        used = actionsToday + monthRows.reduce((total, row) => total + row.units, 0);
      }
      if (used + units > limit) {
        return respond({ status: "limited", plan, bucket, used, limit, remaining: Math.max(limit - used, 0) });
      }
      const id = randomUUID();
      rows.push({ id, key, action, units, day, status: "reserved", expiresAt: now() + args.p_lease_ms });
      return respond({ status: "admitted", id });
    }

    expect(name).toBe("finish_ai_action");
    const row = rows.find((row) => row.id === args.p_id);
    if (!row) throw new Error("Unexpected reservation id");
    if (row.status === "reserved") row.status = args.p_success ? "confirmed" : "released";
    const newExtracts = rows.filter((r) => r.status === "confirmed" && !suggestion(r.action)).length;
    return respond({ status: row.status, plan, extract_count: extracts + (plan === "free" ? newExtracts : 0), first_extract: false });
  });
  return rows;
}

function chatResult(output: unknown) {
  return {
    model: "gpt-4.1-mini-fixture",
    usage: { prompt_tokens: 1220, prompt_tokens_details: { cached_tokens: 1024 }, completion_tokens: 33 },
    choices: [{ message: { content: JSON.stringify(output) } }],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.monthly = 300;
  vi.stubEnv("OPENAI_API_KEY", "synthetic-test-key");
  vi.stubEnv("TEXT2TASK_CLIENT_SHARE_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.extractText.mockResolvedValue({ tasks: [], project: null });
  mocks.extractImage.mockResolvedValue({ tasks: [], raw_input: "fixture" });
  mocks.context.mockResolvedValue({ ok: true, userId: USER_ID, context: { project: { id: PROJECT_ID } } });
  mocks.analyze.mockResolvedValue({ status: 200, response: { ok: true } });
  mocks.ocr.mockResolvedValue({ rawInput: "fixture" });
  mocks.loadShare.mockResolvedValue({ ok: true, data: { messageId: MESSAGE_ID, projectId: PROJECT_ID, body: "fixture" } });
  mocks.createShareAudit.mockResolvedValue({ ok: true, data: { id: UPDATE_ID } });
  mocks.facts.mockResolvedValue({ ok: true, facts: {} });
  mocks.chat.mockImplementation(async ({ messages }) => messages[0].content.includes("task previews")
    ? chatResult({ results: batchInput.tasks.map(({ previewId }) => ({ previewId, suggestions: [] })) })
    : chatResult([]));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(routes)("$action", ({ send, provider, action, units }) => {
  it("reserves before calling the provider once and confirms on success", async () => {
    const rows = ledger();
    const key = randomUUID();
    expect((await send(key)).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "reserve_ai_action", {
      p_user_id: USER_ID, p_action: action, p_request_id: key, p_units: units,
      p_free_lifetime_limit: 30, p_free_suggestions_daily_limit: 20, p_pro_daily_limit: 100,
      p_pro_monthly_limit: 300, p_lease_ms: AI_TIMING_MS.reservationLease,
    });
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(provider.mock.invocationCallOrder[0]);
    expect(mocks.rpc.mock.invocationCallOrder[1]).toBeGreaterThan(provider.mock.invocationCallOrder[0]);
    expect(rows).toMatchObject([{ key, action, units, status: "confirmed" }]);
  });

  it("blocks Free at the applicable limit before calling the provider", async () => {
    const rows = ledger({ extracts: 31, suggestionsToday: 20 });
    const limit = suggestion(action) ? 20 : 30;
    const response = await send(randomUUID());
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      success: false, error: "FREE_EXTRACT_LIMIT_REACHED", message: expect.stringMatching(/upgrade to Pro/i),
      plan: "free", extract_count: limit === 20 ? 20 : 31, extract_limit: limit,
      remaining_extracts: 0, upgrade_required: true, credit_packs_available: !suggestion(action),
    });
    expect(rows).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it("blocks Pro when this request would exceed 100 combined units", async () => {
    ledger({ plan: "pro", actionsToday: 101 - units });
    const response = await send(randomUUID());
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      success: false, error: "AI_DAILY_LIMIT_REACHED", plan: "pro", upgrade_required: false,
      message: "AI is temporarily unavailable for your account. Please try again tomorrow.",
    });
    expect(provider).not.toHaveBeenCalled();
  });

  it("releases on provider failure and permits a retry with the same key", async () => {
    const key = randomUUID();
    const rows = ledger(suggestion(action) ? { suggestionsToday: 20 - units } : { extracts: 29 });
    provider.mockRejectedValueOnce(new Error("Synthetic provider failure"));
    expect((await send(key)).status).toBeGreaterThanOrEqual(500);
    expect(rows).toMatchObject([{ status: "released" }]);
    expect((await send(key)).status).toBe(200);
    expect(rows).toMatchObject([{ status: "released" }, { status: "confirmed" }]);
  });
});

it("streams actual extraction milestones and releases the reservation if the browser cancels", async () => {
  const rows = ledger({ extracts: 29 });
  const key = randomUUID();
  const sending = Promise.withResolvers<AbortSignal>();
  mocks.extractText.mockImplementationOnce((_input, provider: AiProviderContext, report: ReportExtractionStep) => {
    report("tasks");
    sending.resolve(provider.signal);
    return new Promise((_resolve, reject) => {
      provider.signal.addEventListener("abort", () => reject(provider.signal.reason), { once: true });
    });
  });
  const streamRequest = new NextRequest("https://example.invalid/api/extract", {
    method: "POST", headers: { Accept: EXTRACTION_STREAM, "Idempotency-Key": key },
    body: JSON.stringify({ input: "Add review." }),
  });
  const response = await extractText(streamRequest);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Extraction response did not stream");
  const { value } = await reader.read();
  expect(new TextDecoder().decode(value)).toContain('"step":"reading"');
  const providerSignal = await sending.promise;
  expect(rows).toMatchObject([{ status: "reserved" }]);
  await reader.cancel();
  await vi.waitFor(() => expect(rows).toMatchObject([{ status: "released" }]));
  expect(providerSignal.aborted).toBe(true);

  mocks.extractText.mockImplementationOnce((_input, _provider, report: ReportExtractionStep) => {
    report("tasks");
    report("details");
    return { tasks: [] };
  });
  const retry = await extractText(new NextRequest("https://example.invalid/api/extract", {
    method: "POST", headers: { Accept: EXTRACTION_STREAM, "Idempotency-Key": key },
    body: JSON.stringify({ input: "Add review." }),
  }));
  const observe = vi.fn();
  expect(await readExtractionResponse(retry, observe)).toMatchObject({ ok: true });
  expect(observe.mock.calls.flat()).toEqual(["reading", "tasks", "details", "done"]);
  expect(rows).toMatchObject([{ status: "released" }, { status: "confirmed" }]);
});

it("releases for timeouts, invalid extraction output and in-band analyzer failures", async () => {
  const rows = ledger();
  mocks.extractText.mockRejectedValueOnce(new TextExtractionError("extraction_timeout", "timeout"));
  mocks.extractImage.mockRejectedValueOnce(new ImageExtractionError("invalid_model_output", "invalid"));
  mocks.analyze.mockResolvedValue({ status: 502, response: { ok: false, error: "invalid facts" } });
  mocks.facts.mockResolvedValue({ ok: false, error: "invalid facts" });
  const results = await Promise.all(routes.slice(0, 5).map(({ send }) => send(randomUUID())));
  expect(results.map(({ status }) => status)).toEqual([504, 502, 502, 502, 500]);
  expect(rows.map(({ status }) => status)).toEqual(Array(5).fill("released"));
  expect(mocks.ocr).toHaveBeenCalledTimes(1);
  expect(mocks.markFailed).toHaveBeenCalledWith(UPDATE_ID);
});

it("releases for malformed single suggestions and incomplete batch results", async () => {
  const rows = ledger();
  mocks.chat.mockResolvedValueOnce(chatResult([{}])).mockResolvedValueOnce(chatResult({ results: [] }));
  expect((await routes[5].send(randomUUID())).status).toBe(500);
  expect((await routes[6].send(randomUUID())).status).toBe(500);
  expect(rows.map(({ status }) => status)).toEqual(["released", "released"]);
  expect(mocks.rpc).toHaveBeenNthCalledWith(2, "finish_ai_action", expect.objectContaining({
    p_success: false,
    p_provider_calls: [{ model: "gpt-4.1-mini-fixture", input_tokens: 1220, cached_input_tokens: 1024, output_tokens: 33 }],
  }));
});

it("counts all items actually sent in a batch and reports how many would still fit", async () => {
  const rows = ledger({ suggestionsToday: 18 });
  const response = await routes[6].send(randomUUID());
  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({ extract_count: 18, remaining_extracts: 2 });
  expect(mocks.chat).not.toHaveBeenCalled();

  const input = { tasks: batchInput.tasks.slice(0, 2) };
  mocks.chat.mockResolvedValueOnce(chatResult({
    results: input.tasks.map(({ previewId }) => ({ previewId, suggestions: [] })),
  }));
  expect((await suggestBatch(json("tasks/suggest-batch", input, randomUUID()))).status).toBe(200);
  expect(mocks.chat).toHaveBeenCalledTimes(1);
  const messages = mocks.chat.mock.calls[0][0].messages;
  expect(messages[1].content).toContain('"previewId": "second"');
  expect(messages[1].content).not.toContain('"previewId": "third"');
  expect(rows).toMatchObject([{ action: "suggest_batch", units: 2, status: "confirmed" }]);
  expect(mocks.rpc).toHaveBeenLastCalledWith("finish_ai_action", expect.objectContaining({
    p_success: true,
    p_provider_calls: [{ model: "gpt-4.1-mini-fixture", input_tokens: 1220, cached_input_tokens: 1024, output_tokens: 33 }],
  }));
});

it("does not call the provider or settle again for concurrent and completed retries", async () => {
  const rows = ledger();
  const key = randomUUID();
  let started!: () => void;
  let complete!: () => void;
  const providerStarted = new Promise<void>((resolve) => { started = resolve; });
  const providerPaused = new Promise<void>((resolve) => { complete = resolve; });
  mocks.extractText.mockImplementationOnce(async () => {
    started();
    await providerPaused;
    return { tasks: [] };
  });
  const original = routes[0].send(key);
  await providerStarted;
  expect((await routes[0].send(key)).status).toBe(409);
  complete();
  expect((await original).status).toBe(200);
  expect((await routes[0].send(key)).status).toBe(409);
  expect(mocks.extractText).toHaveBeenCalledTimes(1);
  expect(rows).toMatchObject([{ key, status: "confirmed" }]);
});

it("admits only the remaining units when requests compete across routes", async () => {
  const rows = ledger({ plan: "pro", actionsToday: 96 });
  const results = await Promise.all([
    routes[6].send(randomUUID()),
    routes[0].send(randomUUID()),
    ...Array.from({ length: 8 }, () => routes[3].send(randomUUID())),
  ]);
  const confirmed = rows.filter(({ status }) => status === "confirmed");
  expect(confirmed.reduce((total, row) => total + row.units, 0)).toBe(4);
  expect(results.filter(({ status }) => status === 402).length).toBeGreaterThan(0);
});

it("does not create a Share update draft when quota denies admission", async () => {
  ledger({ extracts: 30 });
  expect((await routes[4].send(randomUUID())).status).toBe(402);
  expect(mocks.createShareAudit).not.toHaveBeenCalled();
  expect(mocks.facts).not.toHaveBeenCalled();
});

it("recovers an expired reservation without letting its late result confirm the replacement", async () => {
  let time = 0;
  const rows = ledger({ extracts: 29, now: () => time });
  const key = randomUUID();
  let started!: () => void;
  let complete!: () => void;
  const providerStarted = new Promise<void>((resolve) => { started = resolve; });
  const providerPaused = new Promise<void>((resolve) => { complete = resolve; });
  mocks.extractText.mockImplementationOnce(async () => {
    started();
    await providerPaused;
    return { tasks: [] };
  });
  const original = routes[0].send(key);
  await providerStarted;
  time = AI_TIMING_MS.reservationLease;
  expect((await routes[0].send(key)).status).toBe(200);
  complete();
  expect((await original).status).toBe(500);
  expect(rows).toMatchObject([{ status: "expired" }, { status: "confirmed" }]);
  expect(rows[0].id).not.toBe(rows[1].id);
  expect((await routes[0].send(randomUUID())).status).toBe(402);
});

it("retries an ambiguous confirmation for the same reservation", async () => {
  const rows = ledger();
  const runRpc = mocks.rpc.getMockImplementation()!;
  mocks.rpc.mockImplementation((name: string, args: RpcParams) => {
    const result = runRpc(name, args);
    if (name === "finish_ai_action" && mocks.rpc.mock.calls.length === 2) {
      throw new Error("Lost confirmation response");
    }
    return result;
  });
  expect((await routes[0].send(randomUUID())).status).toBe(200);
  expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[2]);
  expect(rows).toMatchObject([{ status: "confirmed" }]);
  expect(mocks.extractText).toHaveBeenCalledTimes(1);
});

it("enforces the Pro calendar-month fallback across days and resets at the UTC month boundary", async () => {
  mocks.config.monthly = 2;
  let time = Date.parse("2026-01-30T23:59:59Z");
  ledger({ plan: "pro", now: () => time });
  expect((await routes[0].send(randomUUID())).status).toBe(200);
  time = Date.parse("2026-01-31T23:59:59Z");
  expect((await routes[0].send(randomUUID())).status).toBe(200);
  const rejection = await routes[0].send(randomUUID());
  expect(rejection.status).toBe(402);
  expect(await rejection.json()).toMatchObject({
    error: "AI_MONTHLY_LIMIT_REACHED", extract_limit: 2, remaining_extracts: 0, credit_packs_available: true,
  });
  expect(mocks.extractText).toHaveBeenCalledTimes(2);
  time = Date.parse("2026-02-01T00:00:00Z");
  expect((await routes[0].send(randomUUID())).status).toBe(200);
});

it.each([
  { success: true, status: 200, reservation: "confirmed" },
  { success: false, status: 502, reservation: "released" },
])("settles both screenshot provider calls with reservation $reservation", async ({ success, status, reservation }) => {
  const rows = ledger();
  const ocr = { model: "gpt-5.4-fixture", input_tokens: 500, cached_input_tokens: 0, output_tokens: 50 };
  const analysis = { model: "gpt-4.1-mini-fixture", input_tokens: 1100, cached_input_tokens: 1024, output_tokens: 70 };
  mocks.ocr.mockImplementationOnce(async (_file: File, provider: AiProviderContext) => {
    provider.recordUsage(ocr);
    return { rawInput: "fixture" };
  });
  mocks.analyze.mockImplementationOnce(async (_input: unknown, { provider }: { provider: AiProviderContext }) => {
    provider.recordUsage(analysis);
    return { status, response: success ? { ok: true } : { ok: false, error: "invalid facts" } };
  });
  const response = await routes[3].send(randomUUID());
  expect(response.status).toBe(status);
  if (!success) {
    expect(await response.json()).toEqual({
      ok: false,
      code: "PROJECT_UPDATE_ANALYSIS_FAILED",
      error: "Could not analyze the project update image.",
    });
  }
  expect(rows).toMatchObject([{ status: reservation, units: 1 }]);
  expect(mocks.rpc).toHaveBeenLastCalledWith("finish_ai_action", expect.objectContaining({
    p_success: success, p_provider_calls: [ocr, analysis],
  }));
});
