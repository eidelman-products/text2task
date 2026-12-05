// OpenAI Standard, USD per million tokens, checked 2026-12-05.
// https://developers.openai.com/api/docs/pricing?latest-pricing=standard
const prices = {
  "gpt-5.4": { input: 2.5, cached: 0.25, output: 15 },
  "gpt-5.2": { input: 1.75, cached: 0.175, output: 14 },
  "gpt-4.1-mini": { input: 0.4, cached: 0.1, output: 1.6 },
  "gpt-6.1-terra": { input: 1, cached: 0.05, output: 5, cacheWrite: 1.25 },
  "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5, cacheWrite: 0.125 },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.5 },
};

export function priceFor(model: string) {
  const matched = Object.entries(prices).sort(([a], [b]) => b.length - a.length)
    .find(([name]) => model === name || model.startsWith(name + "-"));
  if (!matched) throw new Error("No verified price for evaluation model");
  return matched[1];
}

export function providerCost(model: string, input: number, cached: number, output: number, writes?: number) {
  const rate = priceFor(model);
  if (![input, cached, output, writes ?? 0].every(value => Number.isSafeInteger(value) && value >= 0)
      || cached > input || (writes ?? 0) > input - cached) {
    throw new Error("Invalid provider token accounting");
  }
  const written = "cacheWrite" in rate ? (writes ?? input - cached) : 0;
  const writeRate = "cacheWrite" in rate ? rate.cacheWrite : rate.input;
  return ((input - cached - written) * rate.input + cached * rate.cached + written * writeRate + output * rate.output) / 1_000_000;
}
