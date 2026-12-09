import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeProjectExtraction } from "./project-extraction-review.server";

const tasks = [
  { client_name: "Studio Gefen", task_title: "Send draft", deadline_text: "" },
  { client_name: "Studio Gefen", task_title: "Replace banner", deadline_text: "" },
];

afterEach(() => vi.useRealTimers());

describe("extraction evidence for review", () => {
  it("keeps both interpretations of next Friday and identifies each task's evidence", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const result = normalizeProjectExtraction(
      "Send draft by Dec 10. Replace banner on Dec 14 or Dec 16. Final delivery by next Friday.",
      { client_name: "Studio Gefen" }, tasks, "Asia/Jerusalem",
    );
    expect(result.project?.deadline_sources).toEqual([
      { task_index: 0, quotes: ["Send draft by Dec 10"] },
      { task_index: 1, quotes: ["Replace banner on Dec 14 or Dec 16"], choices: ["2026-12-14", "2026-12-16"] },
      { quotes: ["Final delivery by next Friday"], choices: ["2026-12-11", "2026-12-18"] },
    ]);
    expect(result.tasks.map(({ deadline_text }) => deadline_text)).toEqual(["2026-12-10", ""]);
  });

  it("records an unambiguous project date for highlighting without asking for confirmation", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const result = normalizeProjectExtraction("Send draft. Replace banner. Final handoff is Dec 24.",
      { client_name: "Studio Gefen" }, tasks, "America/Los_Angeles");
    expect(result.project?.deadline_text).toBe("2026-12-24");
    expect(result.project?.deadline_sources).toEqual([{ quotes: ["Final handoff is Dec 24"] }]);
  });
});
