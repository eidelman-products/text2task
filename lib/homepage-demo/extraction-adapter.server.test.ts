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
