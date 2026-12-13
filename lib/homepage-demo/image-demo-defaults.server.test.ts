import { afterEach, describe, expect, it, vi } from "vitest";

import { createHomepageDemoPublicReviewPayload } from "@/lib/homepage-demo/review-payload.server";
import type { HomepageDemoReviewDraft } from "@/lib/homepage-demo/review-repository.server";

/*
  C2b v2 -- the screenshot demo is off unless both env flags are "true", and
  a screenshot draft is exposed through exactly the same allowlisted public
  payload as a text draft (no raw transcription, no source label).
*/

async function loadConfig() {
  vi.resetModules();
  const { HOMEPAGE_DEMO_CONFIG } = await import("@/lib/homepage-demo/config.server");
  return HOMEPAGE_DEMO_CONFIG;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("HOMEPAGE_DEMO_CONFIG.imageEnabled", () => {
  it.each([
    [undefined, undefined, false],
    ["true", undefined, false],
    ["true", "false", false],
    ["true", "1", false],
    ["false", "true", false],
    [undefined, "true", false],
    ["true", "true", true],
    [" TRUE ", "True", true],
  ])("demo=%s image=%s gives %s", async (demo, image, expected) => {
    vi.stubEnv("TEXT2TASK_HOMEPAGE_DEMO_ENABLED", demo ?? "");
    vi.stubEnv("TEXT2TASK_HOMEPAGE_DEMO_IMAGE_ENABLED", image ?? "");

    expect((await loadConfig()).imageEnabled).toBe(expected);
  });
});

function imageDraft(
  normalizedResult: HomepageDemoReviewDraft["normalizedResult"]
): HomepageDemoReviewDraft {
  return {
    trialId: "trial-1",
    draftId: "draft-1",
    inputType: "image",
    trialStatus: "review_ready",
    draftStatus: "ready",
    normalizedResult,
    editedResult: null,
    expiresAt: new Date(0),
    draftUpdatedAt: "2026-12-13T00:00:00.000Z",
  };
}

const imageTask = {
  client_name: "Sweet Corner Bakery",
  contact_name: "Maya",
  client_phone: "",
  client_email: "",
  client_notes: "",
  task_title: "Add the holiday menu",
  amount: "",
  deadline_text: "Friday",
  priority: "high",
  raw_input: "SECRET TRANSCRIPTION FROM THE SCREENSHOT",
  source: "image",
};

describe("createHomepageDemoPublicReviewPayload for screenshot drafts", () => {
  it("builds the same allowlisted payload as for text drafts", () => {
    const payload = createHomepageDemoPublicReviewPayload(
      imageDraft({
        project: { title: "Homepage update" },
        raw_input: "SECRET TRANSCRIPTION FROM THE SCREENSHOT",
        tasks: [imageTask, { ...imageTask, task_title: "Replace the hero photo" }],
      })
    );

    expect(payload.title).toBe("Homepage update");
    expect(payload.clientName).toBe("Sweet Corner Bakery");
    expect(payload.subtasks.map((task) => task.task)).toEqual([
      "Add the holiday menu",
      "Replace the hero photo",
    ]);
    expect(JSON.stringify(payload)).not.toContain("SECRET TRANSCRIPTION");
    expect(JSON.stringify(payload)).not.toContain('"source"');
  });

  it("rejects a screenshot draft whose tasks are labelled as text", () => {
    expect(() =>
      createHomepageDemoPublicReviewPayload(
        imageDraft({ tasks: [{ ...imageTask, source: "text" }] })
      )
    ).toThrow();
  });

  it("rejects an empty screenshot draft", () => {
    expect(() => createHomepageDemoPublicReviewPayload(imageDraft({ tasks: [] }))).toThrow();
  });
});
