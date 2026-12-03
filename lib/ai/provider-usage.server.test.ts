import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_TIMING_MS } from "./quota-config.server";
import { openAiCallSignal, recordOpenAiChatUsage, recordOpenAiResponseUsage } from "./provider-usage.server";
import { extractProjectFromImage } from "@/lib/extraction/image-extraction.server";
import { extractProjectFromText } from "@/lib/extraction/text-extraction.server";
import { extractProjectUpdateImageInstructions } from "@/lib/project-updates/project-update-image.server";
import { extractProjectUpdateFacts } from "@/lib/project-updates/v2/project-update-facts.server";
import { suggestTaskImprovements } from "@/lib/task-suggestions/task-suggestion.server";

const openAi = vi.hoisted(() => ({ response: vi.fn(), chat: vi.fn() }));
vi.mock("@/lib/openai", () => ({
  openai: { responses: { create: openAi.response }, chat: { completions: { create: openAi.chat } } },
}));

const screenshot = () => new File(["fixture"], "fixture.png", { type: "image/png" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "synthetic-test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("OpenAI usage", () => {
  it("records Responses API metrics for text extraction without changing the result", async () => {
    const recordUsage = vi.fn();
    openAi.response.mockResolvedValue({
      model: "gpt-5.2-fixture",
      usage: { input_tokens: 1641, input_tokens_details: { cached_tokens: 1024 }, output_tokens: 99 },
      output_text: '{"tasks":[]}',
    });
    const signal = new AbortController().signal;
    expect(await extractProjectFromText({ input: "Fixture" }, { recordUsage, signal })).toEqual({ tasks: [] });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: "gpt-5.2-fixture", input_tokens: 1641, cached_input_tokens: 1024, output_tokens: 99,
    });
  });

  it("records image extraction and screenshot OCR responses before parsing their output", async () => {
    const recordUsage = vi.fn();
    const provider = { recordUsage, signal: new AbortController().signal };
    openAi.response.mockResolvedValue({
      model: "gpt-5.4-fixture",
      usage: { input_tokens: 240, input_tokens_details: { cached_tokens: 0 }, output_tokens: 14 },
      output_text: "invalid fixture",
    });
    await expect(extractProjectFromImage({ dataUrl: "data:image/png;base64,AA==" }, provider)).rejects.toMatchObject({
      code: "invalid_model_output",
    });
    await expect(extractProjectUpdateImageInstructions(screenshot(), provider)).rejects.toHaveProperty("status", 502);
    expect(recordUsage.mock.calls).toEqual(Array.from({ length: 2 }, () => [{
      model: "gpt-5.4-fixture", input_tokens: 240, cached_input_tokens: 0, output_tokens: 14,
    }]));
  });

  it("records Chat Completions usage for facts extraction even if the output is invalid", async () => {
    const recordUsage = vi.fn();
    openAi.chat.mockResolvedValue({
      model: "gpt-4.1-mini-fixture",
      usage: { prompt_tokens: 300, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 12 },
      choices: [{ message: { content: "{}" } }],
    });
    expect(await extractProjectUpdateFacts({ rawInput: "Fixture", sourceType: "text" }, {
      recordUsage, signal: new AbortController().signal,
    })).toMatchObject({ ok: false });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: "gpt-4.1-mini-fixture", input_tokens: 300, cached_input_tokens: 0, output_tokens: 12,
    });
  });

  it("keeps missing usage unknown and preserves a provider-reported zero", () => {
    const recordUsage = vi.fn();
    const provider = { recordUsage, signal: new AbortController().signal };
    recordOpenAiChatUsage(provider, "requested-model", { model: "reported-model" });
    recordOpenAiResponseUsage(provider, "requested-model", {
      usage: { input_tokens: 0, input_tokens_details: { cached_tokens: 0 }, output_tokens: 0 },
    });
    expect(recordUsage.mock.calls).toEqual([
      [{ model: "reported-model", input_tokens: null, cached_input_tokens: null, output_tokens: null }],
      [{ model: "requested-model", input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 }],
    ]);
  });

  it("omits invalid token values and model identifiers from the recorded usage", () => {
    const recordUsage = vi.fn();
    recordOpenAiResponseUsage({ recordUsage, signal: new AbortController().signal }, "requested-model", {
      model: "invalid model identifier",
      usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 11 }, output_tokens: -2 },
    });
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      model: "requested-model", input_tokens: 10, cached_input_tokens: null, output_tokens: null,
    });
  });
});

describe("OpenAI deadlines", () => {
  it("combines the per-call timeout and operation deadline before the reservation expires", () => {
    const call = new AbortController();
    const operation = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(call.signal);
    const context = { signal: operation.signal, recordUsage: vi.fn() };
    const signal = openAiCallSignal(context);
    expect(signal.aborted).toBe(false);
    operation.abort();
    expect(signal.aborted).toBe(true);
    const standalone = openAiCallSignal();
    call.abort();
    expect(standalone.aborted).toBe(true);
    expect(timeout).toHaveBeenCalledWith(AI_TIMING_MS.providerTimeout);
    expect(AI_TIMING_MS.providerTimeout).toBeLessThan(AI_TIMING_MS.operationTimeout);
    expect(AI_TIMING_MS.operationTimeout).toBeLessThan(AI_TIMING_MS.reservationLease);
  });

  it("rejects a provider response delivered after the operation has been aborted", async () => {
    const operation = new AbortController();
    openAi.chat.mockImplementationOnce(async () => {
      operation.abort();
      return { choices: [{ message: { content: "[]" } }] };
    });
    await expect(suggestTaskImprovements({ task_title: "Fixture" }, {
      signal: operation.signal, recordUsage: vi.fn(),
    })).rejects.toMatchObject({ code: "suggestion_timeout" });
    expect(openAi.chat.mock.calls[0][1].signal.aborted).toBe(true);
  });
});
