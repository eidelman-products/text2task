import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeProjectExtraction } from "./project-extraction-review.server";

const tasks = [
  { client_name: "Studio Gefen", task_title: "Send draft", deadline_text: "" },
  { client_name: "Studio Gefen", task_title: "Replace banner", deadline_text: "" },
];

afterEach(() => vi.useRealTimers());

describe("extraction evidence for review", () => {
  it.each([
    ["Final delivery by Friday, December 18.", "2026-12-18"],
    ["Deadline: December 30, 2026.", "2026-12-30"],
    ["Deadline: 3 January.", "2027-01-03"],
    ["Final delivery next Friday, December 18, 2026.", "2026-12-18"],
    ["Deadline: Friday 2026-12-18.", "2026-12-18"],
  ])("keeps one calendar date without a review flag for %s", (quote, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const result = normalizeProjectExtraction("Send draft and replace banner.\n" + quote, {}, tasks, "Asia/Jerusalem");
    expect(result.project?.deadline_text).toBe(expected);
    expect(result.project?.deadline_sources).toEqual([{ quotes: [quote.slice(0, -1)] }]);
    expect(result.project?.deadline_review_quote).toBeUndefined();
    expect(result.tasks.every(task => !task.deadline_text)).toBe(true);
  });

  it("keeps calendar dates separate from an ambiguous milestone in the same message", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const result = normalizeProjectExtraction("Replace banner by Friday, December 18. Final files by end of month.",
      {}, tasks, "Asia/Jerusalem");
    expect(result.project?.deadline_sources).toEqual([
      { task_index: 1, quotes: ["Replace banner by Friday, December 18"] },
      { quotes: ["Final files by end of month"], choices: ["2026-12-31"] },
    ]);
    expect(result.tasks[1].deadline_text).toBe("2026-12-18");
  });

  it.each([
    ["Unknown client", "my pizzeria", "", "Pizzeria website"],
    ["coffee shop", "our coffee shop", "Coffee shop", "Coffee shop website"],
    ["eBay", "eBay", "eBay", "eBay — Website"],
    ["iDesign", "iDesign", "iDesign", "iDesign — Website"],
  ])("uses a descriptive title and preserves brand spelling for %s", (name, phrase, client, title) => {
    const result = normalizeProjectExtraction("Build a website for " + phrase,
      { client_name: name, title: name + " — Website", primary_deliverable: "Website" },
      [{ client_name: name, task_title: "Build website", deadline_text: "" }]);
    expect(result.project).toMatchObject({ title, client_name: client });
    expect(result.tasks[0].client_name).toBe(client);
  });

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
