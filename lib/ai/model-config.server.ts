import "server-only";

export const AI_MODELS = {
  extract_text: "gpt-6.1-terra",
  extract_image: "gpt-6.1-terra",
  analyze_text: "gpt-4.1-mini",
  analyze_image: "gpt-4.1-mini",
  analyze_image_ocr: "gpt-5.4",
  analyze_share_message: "gpt-4.1-mini",
  suggest_task: "gpt-6-luna",
  suggest_batch: "gpt-4.1-mini",
  legacy_project_update: "gpt-4.1-mini",
} satisfies Record<string, string>;

export function promptCacheKey(action: keyof typeof AI_MODELS, model = AI_MODELS[action]) {
  return /^(gpt-6|gpt-5\.[6-9])/.test(model) ? {} : { prompt_cache_key: `text2task:${action}:v2` };
}

export function extractionModelOptions(action: "extract_text" | "extract_image", model: string) {
  return {
    model,
    ...promptCacheKey(action, model),
    ...(/^gpt-6/.test(model) ? { reasoning: { effort: "none" as const } } : {}),
  };
}

export function chatModelOptions(action: keyof typeof AI_MODELS, temperature?: number) {
  const model = AI_MODELS[action];
  return {
    model,
    ...promptCacheKey(action),
    ...(/^gpt-6/.test(model) ? { reasoning_effort: "none" as const } : { temperature }),
  };
}
