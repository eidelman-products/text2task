import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import OpenAI from "openai";
import { expect, test, vi } from "vitest";
import corpus from "./cases.json";
import mini from "./mini.json";
import { priceFor, providerCost } from "./pricing";
import { budgetFrom, dateFrom, score, type Budget, type Expected, type Observed } from "./scoring";
import type { AiProviderUsage } from "@/lib/ai/provider-usage.server";
import type { ExistingProjectUpdateContext } from "@/lib/project-updates/project-update-types";
import { detectProjectUpdateSender, matchProjectUpdateSender, type SenderDirectoryEntry } from "@/lib/project-updates/project-update-sender";
import { getDefaultSelectedItemIds } from "@/app/components/dashboard/tasks/project-updates/project-update-ui-types";

const mock = vi.hoisted(() => ({ api: undefined as OpenAI | undefined }));
vi.mock("@/lib/openai", () => ({
  get openai() {
    if (!mock.api) throw new Error("Live evaluation client has not started");
    return mock.api;
  },
}));
vi.mock("@/lib/ai/model-config.server", async (loadOriginal) => {
  const actual = await loadOriginal<typeof import("@/lib/ai/model-config.server")>();
  const model = process.env.AI_EVAL_EXTRACTION_MODEL;
  if (!model) return actual;
  priceFor(model);
  return { ...actual, AI_MODELS: { ...actual.AI_MODELS, extract_text: model, extract_image: model } };
});

type LedgerEvent = { id: string; phase: string; caseId: string; amount: number };
type Fixture = (typeof corpus.cases)[number] | (typeof mini)[number];
const currentCase = new AsyncLocalStorage<string>();
const apiHost = "https://api.openai.com";
const maxOutput = 1400;
const maxBudgetLimit = 5.8;
const endpoint = new Set(["/v1/responses", "/v1/chat/completions"]);
const safeStatus = new Set([400, 401, 403, 404, 405, 413, 422, 429]);
let admissionFailure: string | undefined;

function existingCharges(file: string): Map<string, number> {
  const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : [];
  const charges = new Map<string, number>();
  for (const line of lines) {
    const entry: LedgerEvent = JSON.parse(line);
    if (!entry.id || typeof entry.amount !== "number" || entry.amount < 0 || !Number.isFinite(entry.amount)) {
      throw new Error("Invalid evaluation ledger");
    }
    charges.set(entry.id, entry.amount);
  }
  return charges;
}

function runProvider(ledger: string, phase: string, apiKey: string, budgetLimit: number, candidate?: string) {
  const charges = existingCharges(ledger);
  const nativeFetch = globalThis.fetch;
  return new OpenAI({
    apiKey,
    baseURL: apiHost + "/v1",
    maxRetries: 0,
    fetch: async (input, init) => {
      const caseId = currentCase.getStore();
      if (!caseId || typeof init?.body !== "string") throw new Error("Unexpected evaluation request");
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.origin !== apiHost || !endpoint.has(url.pathname)) throw new Error("Unexpected evaluation destination");
      const json = JSON.parse(init.body);
      if (candidate) {
        json.model = candidate;
        delete json.temperature;
        if (url.pathname === "/v1/responses") json.reasoning = { effort: "none" };
        else json.reasoning_effort = "none";
      }
      const rate = priceFor(json.model);
      json.store = false;
      if (url.pathname === "/v1/responses") json.max_output_tokens = maxOutput;
      else json.max_completion_tokens = maxOutput;
      const withoutImages = JSON.stringify(json).replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, "");
      const estimatedInput = Buffer.byteLength(withoutImages) + 1700 + (init.body.includes("data:image/png") ? 7000 : 0);
      const conservativeRate = "cacheWrite" in rate ? rate.cacheWrite : rate.input;
      const reserve = (estimatedInput * conservativeRate + maxOutput * rate.output) / 1_000_000;
      const runningMax = [...charges.values()].reduce((total, amount) => total + amount, 0);
      if (admissionFailure || runningMax + reserve >= budgetLimit) {
        admissionFailure = admissionFailure ?? "OpenAI spend guard reached";
        throw new Error(admissionFailure);
      }
      const id = crypto.randomUUID();
      const record = (amount: number) => {
        charges.set(id, amount);
        appendFileSync(ledger, JSON.stringify({ id, phase, caseId, amount } satisfies LedgerEvent) + "\n");
      };
      record(reserve);
      let response: Response;
      try {
        response = await nativeFetch(url, { ...init, body: JSON.stringify(json), redirect: "error" });
      } catch (error) {
        // Track an ambiguous transport failure at the reserved upper bound.
        const cause = error instanceof Error && error.cause;
        const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
        if (["ENOTFOUND", "EAI_AGAIN", "EACCES", "EPERM", "ECONNREFUSED", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(String(code))) {
          record(0);
          admissionFailure = "OpenAI connection failed before the request could be sent";
        }
        throw error;
      }
      const data = await response.clone().json().catch(() => null);
      if (!response.ok) {
        if (safeStatus.has(response.status)) record(0);
        if ([401, 403, 404].includes(response.status)) admissionFailure = "OpenAI rejected access or model availability (HTTP " + response.status + ")";
        console.info(phase, caseId, "provider HTTP", response.status);
        return response;
      }
      const u = data?.usage;
      const inTokens = u?.input_tokens ?? u?.prompt_tokens;
      const outTokens = u?.output_tokens ?? u?.completion_tokens;
      const details = u?.input_tokens_details ?? u?.prompt_tokens_details;
      const cached = details?.cached_tokens;
      const writes = details?.cache_write_tokens ?? details?.cache_creation_input_tokens;
      if (Number.isInteger(inTokens) && Number.isInteger(outTokens) && Number.isInteger(cached)) {
        const amount = providerCost(json.model, inTokens, cached, outTokens, Number.isInteger(writes) ? writes : undefined);
        record(amount);
        if (amount > reserve) admissionFailure = "Provider usage exceeded its reserved upper bound";
      }
      return response;
    },
  });
}

function contextFor(fixture: Fixture): ExistingProjectUpdateContext {
  const projectKey = "project" in fixture ? fixture.project : null;
  const gym = projectKey === "gym" || projectKey === "gym-preview";
  const gymPreview = projectKey === "gym-preview";
  const client = gym ? "Urban Fit Gym" : "Sweet Crumbs";
  const project = {
    id: "synthetic-project", user_id: "synthetic-owner", client_id: "synthetic-client",
    title: gymPreview ? client : client + (gym ? " — Website" : " — Brand assets"), summary: null,
    client_name: client, contact_name: gym ? "Mike" : "Dana",
    amount: gymPreview ? "650 USD" : "1800 USD", amount_value: gymPreview ? 650 : 1800, currency_code: "USD",
    deadline_text: "2026-12-29", deadline_date: "2026-12-29", priority: null,
    priority_source: "unknown" as const, status: "In Progress", created_at: null, updated_at: null,
  };
  return {
    project,
    client: { id: "synthetic-client", name: client, phone: null, email: null, notes: null },
    subtasks: (projectKey === "empty" ? [] : projectKey === "ambiguous" ? ["Logo concepts", "Logo files"] : gym ? ["Website homepage", "Instagram templates"] :
      [projectKey === "bakery-preview" ? "Create 2-3 logo concepts" : "Logo concepts", "First draft", "Cup sleeves"]).map((title, index) => ({
      id: index + 1, project_id: project.id, task_title: title, status: "New", priority: null,
      deadline_text: null, deadline_date: null, amount: null, subtask_order: index,
      created_at: null, updated_at: null,
    })),
  };
}

function senderDirectoryFor(fixture: Fixture): SenderDirectoryEntry[] {
  if (fixture.id !== "preview-dana-here-wrong-project" && fixture.id !== "named-screenshot") return [];
  return [{ clientId: "synthetic-bakery", organization: "Sweet Crumbs", contacts: ["Dana"],
    projectId: "synthetic-bakery-project", projectTitle: "Sweet Crumbs — Brand assets" }];
}

test("explicit manual AI quality and cost evaluation", async () => {
  const phase = process.env.AI_EVAL_LIVE;
  const ledger = process.env.AI_EVAL_LEDGER;
  const results = process.env.AI_EVAL_RESULTS;
  const candidate = process.env.AI_EVAL_MODEL;
  const budgetLimit = Number(process.env.AI_EVAL_CAP_USD ?? maxBudgetLimit);
  if (!phase || process.env.CI || !ledger || !results || !path.isAbsolute(ledger) || !path.isAbsolute(results)) {
    throw new Error("Run the live evaluation explicitly outside CI with an absolute ledger and results file");
  }
  if (!Number.isFinite(budgetLimit) || budgetLimit <= 0 || budgetLimit > maxBudgetLimit) {
    throw new Error("Invalid evaluation spend cap");
  }
  const envFile = path.resolve("../..", ".env.local");
  const { OPENAI_API_KEY: apiKey } = parseEnv(readFileSync(envFile, "utf8"));
  if (!apiKey?.startsWith("sk-")) throw new Error("The approved local OpenAI key is unavailable");
  process.env.OPENAI_API_KEY = apiKey;
  process.env.TZ = corpus.timeZone;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(corpus.referenceDate + "T10:00:00Z"));
  mock.api = runProvider(ledger, phase, apiKey, budgetLimit, candidate);
  const [
    { extractProjectFromText }, { extractProjectFromImage }, { extractProjectUpdateImageInstructions },
    { extractProjectUpdateFacts }, { judgeProjectUpdateFacts }, { suggestTaskImprovements, suggestBatchTaskImprovements },
    { buildPreviewProjectGroups },
  ] = await Promise.all([
    import("@/lib/extraction/text-extraction.server"), import("@/lib/extraction/image-extraction.server"),
    import("@/lib/project-updates/project-update-image.server"), import("@/lib/project-updates/v2/project-update-facts.server"),
    import("@/lib/project-updates/v2/project-update-judge.server"), import("@/lib/task-suggestions/task-suggestion.server"),
    import("@/app/components/dashboard/editable-preview-list"),
  ]);
  const filter = new Set((process.env.AI_EVAL_CASES ?? "").split(",").filter(Boolean));
  const done = new Set((existsSync(results) ? readFileSync(results, "utf8").trim().split("\n").filter(Boolean) : [])
    .map(line => JSON.parse(line).id));
  const fixtures = [...corpus.cases, ...mini].filter(fixture => !done.has(fixture.id) && (!filter.size || filter.has(fixture.id)));
  let next = 0;
  async function runCase(fixture: Fixture, calls: AiProviderUsage[]): Promise<Observed> {
    const provider = { signal: AbortSignal.timeout(90_000), recordUsage: (usage: AiProviderUsage) => calls.push(usage) };
    const shot = fixture.action.endsWith("_image") ? readFileSync(path.resolve("evals/screenshots", (("screenshot" in fixture && fixture.screenshot) || fixture.id) + ".png")) : null;
    if (fixture.action === "extract_text" || fixture.action === "extract_image") {
      const result = shot
        ? await extractProjectFromImage({ dataUrl: "data:image/png;base64," + shot.toString("base64"), timeZone: corpus.timeZone }, provider)
        : await extractProjectFromText({ input: fixture.message, timeZone: corpus.timeZone }, provider);
      const project = "project" in result ? result.project : undefined;
      const group = buildPreviewProjectGroups(result.tasks.map((task, index) => ({
        previewId: String(index), task: task.task_title, client: task.client_name, amount: task.amount, status: "New",
        deadline: task.deadline_text, priority: task.priority === "high" ? "High" : task.priority === "low" ? "Low" : "Medium",
        source: task.source,
      })), project ?? null)[0];
      return {
        needsCheck: Boolean(project?.deadline_review_quote || project?.deadline_sources?.some(source => source.choices)),
        client: group?.clientName ?? null, title: group?.projectTitle ?? null,
        budget: budgetFrom(group?.amount, project?.currency_code), projectDeadline: dateFrom(group?.deadline),
        tasks: result.tasks.map(task => ({ title: task.task_title, due: task.deadline_text || null })),
      };
    }

    if (fixture.action === "suggest_task" || fixture.action === "suggest_batch") {
      const expected: Expected = fixture.expected;
      const names = expected.suggestionTasks ?? [];
      if (fixture.action === "suggest_task") {
        const suggestions = await suggestTaskImprovements({ task_title: fixture.message }, provider);
        return { suggestionTasks: suggestions.some(item => item.field === "deadline" || item.field === "title" || item.field === "general") ? names : [] };
      }
      const rows = await suggestBatchTaskImprovements(names.map((name, index) => ({
        previewId: String(index), client_name: "Synthetic studio", task_title: name, amount: "",
        deadline_text: "", priority: "Medium", source: "Text",
      })), provider);
      return { suggestionTasks: rows.filter(row => row.suggestions.length > 0).map(row => row.appliedTask.task_title) };
    }

    const image = shot ? await extractProjectUpdateImageInstructions(new File([new Uint8Array(shot)], "eval.png", { type: "image/png" }), provider) : null;
    const rawInput = image?.rawInput ?? fixture.message;
    const facts = await extractProjectUpdateFacts({
      rawInput, sourceType: fixture.action === "analyze_share_message" ? "client_share" : shot ? "image" : "text",
    }, provider);
    if (!facts.ok) throw new Error("Invalid facts or provider failure");
    const context = contextFor(fixture);
    const sourceText = image?.extraction.rawTranscription || facts.normalizedRawInput;
    const senderMismatch = matchProjectUpdateSender(detectProjectUpdateSender(facts.facts.sender, sourceText), context,
      senderDirectoryFor(fixture));
    const { decisions } = judgeProjectUpdateFacts({ facts: facts.facts, context,
      sourceText, timeZone: corpus.timeZone, senderMismatch });
    const budgetItem = decisions.find(item => item.itemType === "budget_change" && item.kind === "apply");
    const budget = budgetItem?.newValue;
    const deadline = decisions.find(item => item.itemType === "deadline_change" && item.kind === "apply")?.newValue;
    const amount = typeof budget?.amount_value === "number" ? budget.amount_value : undefined;
    const operation = typeof budget?.budget_operation === "string" ? budget.budget_operation : budget ? "set" : undefined;
    const options: unknown[] | undefined = Array.isArray(budget?.budget_options) ? budget.budget_options : undefined;
    const unselectedBudgetOptions = options && !budget?.budget_choice && amount === undefined && budgetItem?.description &&
      (image?.extraction.rawTranscription || facts.normalizedRawInput).replace(/\s+/g, " ").includes(budgetItem.description.replace(/\s+/g, " "))
      ? options.flatMap((option): Budget[] => {
        if (!option || typeof option !== "object" || !("budget_operand" in option) || !("amount_value" in option) ||
            !("budget_operation" in option) || !("currency_code" in option) || typeof option.budget_operand !== "number" ||
            typeof option.amount_value !== "number" || typeof option.budget_operation !== "string") return [];
        return [{ amount: option.budget_operand, total: option.amount_value, operation: option.budget_operation,
          currency: typeof option.currency_code === "string" ? option.currency_code : undefined }];
      }) : undefined;
    return {
      budget: budget && !options ? {
        amount: typeof budget.budget_operand === "number" ? budget.budget_operand : amount,
        total: amount, operation, currency: typeof budget.currency_code === "string" ? budget.currency_code : undefined,
      } : null,
      unselectedBudgetOptions,
      projectDeadline: typeof deadline?.deadline_date === "string" ? deadline.deadline_date : null,
      tasks: decisions.filter(item => item.kind === "apply" && ["new_subtask", "update_subtask"].includes(item.itemType)).map(item => ({
        title: typeof item.newValue?.task_title === "string" ? item.newValue.task_title :
          context.subtasks.find(task => task.id === Number(item.targetTaskId))?.task_title ?? item.title,
        due: typeof item.newValue?.deadline_date === "string" ? item.newValue.deadline_date :
          typeof item.newValue?.deadline_text === "string" ? item.newValue.deadline_text : null,
      })),
      reviewTitle: decisions.find(item => item.kind === "needs_review")?.title,
      reviewCount: decisions.filter(item => item.kind === "needs_review").length,
      identityCount: decisions.filter(item => item.targetField === "client_identity").length,
      mismatch: decisions.some(item => item.id === "client-mismatch"),
      needsCheck: decisions.some(item => item.kind === "needs_review"),
      senderWarning: decisions.find(item => item.id === "client-mismatch")?.description ?? undefined,
      noPreselection: getDefaultSelectedItemIds(decisions.map(item => ({ id: item.id, type: item.itemType, target_field: item.targetField, new_value: item.newValue }))).length === 0,
      budgetTitle: budgetItem?.title,
    };
  }

  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < fixtures.length && !admissionFailure) {
        const fixture = fixtures[next++];
        await currentCase.run(fixture.id, async () => {
          const calls: AiProviderUsage[] = [];
          let actual: Observed = {};
          let failed = false;
          try {
            actual = await runCase(fixture, calls);
          } catch {
            failed = true;
          }
          const fields = score(fixture.expected, actual);
          if (failed) for (const field of Object.keys(fields)) fields[field] = 0;
          appendFileSync(results, JSON.stringify({ id: fixture.id, action: fixture.action, phase,
            fields, calls, failed, actual }) + "\n");
          console.info(phase, fixture.id, failed ? "failed" : "measured", calls.length);
        });
      }
    }));
  } finally {
    vi.useRealTimers();
  }
  expect(admissionFailure).toBeUndefined();
});
