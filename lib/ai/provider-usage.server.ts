import "server-only";

import { AI_TIMING_MS } from "@/lib/ai/quota-config.server";

export type AiProviderUsage = {
  model: string;
  input_tokens: number | null;
  cached_input_tokens: number | null;
  output_tokens: number | null;
};

export type AiProviderContext = {
  signal: AbortSignal;
  recordUsage: (usage: AiProviderUsage) => void;
};

export function openAiCallSignal(context?: AiProviderContext): AbortSignal {
  const timeout = AbortSignal.timeout(AI_TIMING_MS.providerTimeout);
  return context ? AbortSignal.any([context.signal, timeout]) : timeout;
}

function tokenCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function recordUsage(
  context: AiProviderContext | undefined,
  requestedModel: string,
  reportedModel?: string,
  input?: number | null,
  cached?: number | null,
  output?: number | null,
) {
  if (!context) return;
  const inputTokens = tokenCount(input);
  const cachedTokens = tokenCount(cached);
  const model = typeof reportedModel === "string" ? reportedModel.trim() : "";
  context.recordUsage({
    model: /^[A-Za-z0-9._:-]{1,128}$/.test(model) ? model : requestedModel,
    input_tokens: inputTokens,
    cached_input_tokens: inputTokens !== null && cachedTokens !== null && cachedTokens > inputTokens
      ? null
      : cachedTokens,
    output_tokens: tokenCount(output),
  });
}

export function recordOpenAiResponseUsage(
  context: AiProviderContext | undefined,
  requestedModel: string,
  response: {
    model?: string;
    usage?: {
      input_tokens: number;
      input_tokens_details?: { cached_tokens?: number } | null;
      output_tokens: number;
    } | null;
  },
) {
  const usage = response.usage;
  recordUsage(context, requestedModel, response.model, usage?.input_tokens,
    usage?.input_tokens_details?.cached_tokens, usage?.output_tokens);
}

export function recordOpenAiChatUsage(
  context: AiProviderContext | undefined,
  requestedModel: string,
  response: {
    model?: string;
    usage?: {
      prompt_tokens: number;
      prompt_tokens_details?: { cached_tokens?: number } | null;
      completion_tokens: number;
    } | null;
  },
) {
  const usage = response.usage;
  recordUsage(context, requestedModel, response.model, usage?.prompt_tokens,
    usage?.prompt_tokens_details?.cached_tokens, usage?.completion_tokens);
}
