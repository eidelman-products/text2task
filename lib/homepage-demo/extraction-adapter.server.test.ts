import { extractProjectFromText } from "@/lib/extraction/text-extraction.server";
import { extractProjectFromImage } from "@/lib/extraction/image-extraction.server";
import { createHomepageDemoPublicReviewPayload } from "./review-payload.server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  extractHomepageDemoImage,
  extractHomepageDemoText,
} from "@/lib/homepage-demo/extraction-adapter.server";
import type { HomepageDemoValidatedImage } from "@/lib/homepage-demo/image-validation.server";
import {
  isHomepageDemoJsonObject,
  omitUndefinedHomepageDemoDraftFields,
} from "@/lib/homepage-demo/json-validation";

const { createResponse } = vi.hoisted(() => ({ createResponse: vi.fn() }));

vi.mock("@/lib/openai", () => ({
  openai: { responses: { create: createResponse } },
}));

const REQUEST = "Please build a simple homepage for my bookkeeping studio.";
const IMAGE: HomepageDemoValidatedImage = {
  format: "png",
  mimeType: "image/png",
  width: 16,
  height: 16,
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
};

const PROJECT = {
  title: "Bookkeeping Studio Homepage",
  client_name: "Bookkeeping Studio",
  priority: null,
};

const TASK = {
  client_name: "Bookkeeping Studio",
  contact_name: "",
  client_phone: "",
  client_email: "",
  client_notes: "",
  task_title: "Build a simple homepage",
  amount: "",
  deadline_text: "",
  priority: "medium",
  raw_input: REQUEST,
};

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  createResponse.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe.each([
  {
    source: "text",
    extract: () => extractHomepageDemoText(REQUEST),
    extraDraftFields: {},
  },
  {
    source: "image",
    extract: () => extractHomepageDemoImage(IMAGE),
    extraDraftFields: { raw_input: REQUEST },
  },
])("homepage demo $source extraction", ({ source, extract, extraDraftFields }) => {
  it("keeps an explicit null priority for a valid task with no deadline review", async () => {
    createResponse.mockResolvedValue({
      output_text: JSON.stringify({
        project: PROJECT,
        tasks: [{ ...TASK, source }],
        ...extraDraftFields,
      }),
    });

    const result = await extract();

    expect(result.normalizedResult).toStrictEqual({
      project: { ...PROJECT, deadline_text: "" },
      tasks: [{ ...TASK, source }],
      ...extraDraftFields,
    });
  });

  it("omits the absent project for a valid empty task list", async () => {
    createResponse.mockResolvedValue({
      output_text: JSON.stringify({ tasks: [], ...extraDraftFields }),
    });

    const result = await extract();

    expect(result.normalizedResult).toStrictEqual({ tasks: [], ...extraDraftFields });
  });

  it("rejects model output that is missing required task properties", async () => {
    createResponse.mockResolvedValue({
      output_text: JSON.stringify({ tasks: [{ source }], ...extraDraftFields }),
    });

    await expect(extract()).rejects.toMatchObject({ code: "text_extraction_invalid_result" });
  });
});

it("leaves invalid JSON visible to the draft validator and does not invoke getters", () => {
  const readTitle = vi.fn(() => undefined);
  const draft = {
    project: {
      deadline_review_date: undefined,
      get title() {
        return readTitle();
      },
    },
    tasks: [],
  };

  expect(isHomepageDemoJsonObject(omitUndefinedHomepageDemoDraftFields(draft))).toBe(false);
  expect(readTitle).not.toHaveBeenCalled();
  expect(isHomepageDemoJsonObject(omitUndefinedHomepageDemoDraftFields({
    project: undefined,
    tasks: [{ task_title: undefined }],
  }))).toBe(false);
});

async function extractReview(input: string, titles: string[], zone = "Asia/Jerusalem") {
  createResponse.mockResolvedValue({
    output_text: JSON.stringify({
      project: { ...PROJECT, amount: "$650" },
      tasks: titles.map(task_title => ({ ...TASK, source: "text", task_title, raw_input: input })),
    }),
  });
  const { normalizedResult } = await extractHomepageDemoText(input, zone);
  return createHomepageDemoPublicReviewPayload({
    normalizedResult, editedResult: null, inputType: "text",
    trialStatus: "review_ready", draftStatus: "ready",
    draftId: "draft", trialId: "trial", expiresAt: new Date(), draftUpdatedAt: "",
  });
}

it("keeps by next Wednesday review evidence without publishing the message", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T10:00:00Z"));
  const input = "Hi Yan, can you redesign the menu page for our coffee shop by next Wednesday? We need new photos for 6 drinks, updated prices, and a link to our Instagram. Budget is $650.";
  const draft = await extractReview(input, ["Redesign the menu page", "Add photos", "Update prices", "Add Instagram link"]);
  expect(JSON.stringify(draft)).not.toContain("Hi Yan");
  expect(draft.subtasks[0]).toMatchObject({ deadlineText: "by next Wednesday", deadlineDate: "2026-12-16" });
  expect(draft.deadlineDate).toBeNull();
});

it("resolves by Friday using the visitor's day across midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T02:00:00Z"));
  const input = "Please redesign the menu page by Friday.";
  const titles = ["Redesign the menu page"];
  expect((await extractReview(input, titles, "America/Los_Angeles")).deadlineDate).toBe("2026-12-18");
  expect((await extractReview(input, titles)).deadlineDate).toBe("2026-12-25");
});

it("shows the project suggestion for by next Wednesday", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T10:00:00Z"));
  const draft = await extractReview("Send the final files by next Wednesday.", ["Send files"]);
  expect(draft).toMatchObject({ deadlineText: "by next Wednesday", deadlineDate: "2026-12-16" });
});

it("keeps a Friday suggestion when the date has no matching task", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T10:00:00Z"));
  const draft = await extractReview("Please finish by Friday. Add photos and update prices.", ["Add photos", "Update prices"]);
  expect(draft).toMatchObject({ deadlineText: "by Friday", deadlineDate: "2026-12-18" });
  expect(JSON.stringify(draft)).not.toContain("Please finish");
});

it("caps both demo inputs only and forwards the provider receipt before validation", async () => {
  const recordUsage = vi.fn();
  const provider = { signal: new AbortController().signal, recordUsage };
  createResponse.mockResolvedValue({
    output_text: "truncated", model: "gpt-6.1-terra",
    usage: { input_tokens: 500, input_tokens_details: { cached_tokens: 100 }, output_tokens: 8192 },
  });
  await expect(extractHomepageDemoText(REQUEST, undefined, provider)).rejects.toThrow();
  await expect(extractHomepageDemoImage(IMAGE, undefined, provider)).rejects.toThrow();
  expect(recordUsage).toHaveBeenCalledTimes(2);
  expect(recordUsage).toHaveBeenCalledWith({
    model: "gpt-6.1-terra", input_tokens: 500, cached_input_tokens: 100, output_tokens: 8192,
  });
  createResponse.mockResolvedValue({ output_text: '{"tasks":[]}' });
  await extractProjectFromText({ input: REQUEST });
  await extractProjectFromImage({ dataUrl: "data:image/png;base64,AA==" });
  expect(createResponse.mock.calls.map(([options]) => options.max_output_tokens))
    .toEqual([8192, 8192, undefined, undefined]);
});

it("uses the same descriptive client and title for an unnamed business in text and screenshot", async () => {
  const input = "Please make a website for my pizzeria.";
  for (const source of ["image", "text"]) {
    const client_name = source === "image" ? "Unassigned" : "pizzeria";
    createResponse.mockResolvedValue({ output_text: JSON.stringify({
      project: { primary_deliverable: "Website", client_name },
      tasks: [{ ...TASK, raw_input: "", client_name, source, task_title: "Build a website" }],
      ...(source === "image" ? { raw_input: input } : {}),
    }) });
    const { normalizedResult } = source === "image"
      ? await extractHomepageDemoImage(IMAGE) : await extractHomepageDemoText(input);
    expect(normalizedResult).toMatchObject({
      project: { client_name: "Pizzeria", title: "Pizzeria website" },
      tasks: [{ client_name: "Pizzeria", raw_input: input }],
    });
  }
});
