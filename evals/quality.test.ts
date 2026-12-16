import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import cases from "./cases.json";
import mini from "./mini.json";
import recordedDana from "./fixtures/dana-add.json";
import { score } from "./scoring";
import { providerCost } from "./pricing";
import { normalizeProjectExtraction } from "@/lib/extraction/project-extraction-review.server";
import { resolveProjectUpdateDeadline } from "@/lib/project-updates/project-update-field-normalizers";
import { calculateBudgetChange, groundBudgetOperation } from "@/lib/project-updates/project-update-review-evidence";
import type { ExistingProjectUpdateContext } from "@/lib/project-updates/project-update-types";
import { judgeProjectUpdateFacts } from "@/lib/project-updates/v2/project-update-judge.server";
import type { ProjectUpdateExtractedFacts } from "@/lib/project-updates/v2/project-update-facts.types";

function projectContext(gym = false): ExistingProjectUpdateContext {
  const name = gym ? "Urban Fit Gym" : "Sweet Crumbs";
  return {
    project: {
      id: "synthetic", user_id: "synthetic-owner", client_id: "synthetic-client",
      title: name, summary: null, client_name: name, contact_name: gym ? "Mike" : "Dana",
      amount: "1800 USD", amount_value: 1800, currency_code: "USD",
      deadline_text: "2026-12-31", deadline_date: "2026-12-31", priority: null,
      priority_source: "unknown", status: null, created_at: null, updated_at: null,
    },
    client: { id: "synthetic-client", name, phone: null, email: null, notes: null },
    subtasks: [{
      id: 1, project_id: "synthetic", task_title: gym ? "Website" : "Logo concepts",
      status: null, priority: null, deadline_text: null, deadline_date: null, amount: null,
      subtask_order: 0, created_at: null, updated_at: null,
    }],
  };
}
const danaSanitized: ProjectUpdateExtractedFacts = {
  ...recordedDana,
  projectChanges: { ...recordedDana.projectChanges, budgetOperation: { ...recordedDana.projectChanges.budgetOperation, operation: "add" } },
};
const danaMessage = "Hi, Dana from Sweet Crumbs. I can add $150 to the overall budget. Please move the logo concepts to Monday. Thanks, Dana";
afterEach(() => {
  vi.useRealTimers();
});

describe("synthetic AI evaluation fixtures", () => {
  it("includes 49 stable cases and 15 local PNGs", () => {
    expect(cases.cases).toHaveLength(49);
    expect(new Set(cases.cases.map(row => row.id)).size).toBe(49);
    const shots = cases.cases.filter(row => row.action.endsWith("_image"));
    expect(shots).toHaveLength(15);
    for (const row of shots) {
      expect(readFileSync(`evals/screenshots/${row.id}.png`).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    }
  });

  it("adds ten distinct review cases and checks the project cap as an increase", () => {
    expect(new Set([...cases.cases, ...mini].map(row => row.id)).size).toBe(59);
    const cap = mini.find(row => row.id === "increase-cap");
    expect(groundBudgetOperation(cap?.message ?? "")).toMatchObject({ operation: "add", amount: 225, currency: "USD" });
    expect(groundBudgetOperation("Do not increase the project cap by $225")).toBeNull();
    expect(groundBudgetOperation("Increase the project cap by 25%")).toBeNull();
    expect(groundBudgetOperation("Increase the project cap to $225")).toBeNull();
  });

  it("scores deadlines and charges cached tokens only once", () => {
    expect(score({ budget: { amount: 150, operation: "add", currency: "USD", total: 1950 } },
      { budget: { amount: 150, operation: "add", currency: "USD", total: 1950 } })).toEqual({ budget: 1, operation: 1 });
    expect(providerCost("gpt-5.4-2026-03-05", 1000, 400, 200)).toBeCloseTo(0.0046, 9);
  });

  it("scores a correct budget option only when the review leaves the two interpretations unselected", () => {
    const add = { amount: 150, operation: "add", currency: "USD", total: 1950 };
    const set = { ...add, operation: "set", total: 150 };
    expect(score({ budget: add }, { unselectedBudgetOptions: [add, set] })).toEqual({ budget: 1, operation: 1 });
    expect(score({ budget: add }, { budget: set, unselectedBudgetOptions: [add, set] })).toEqual({ budget: 0, operation: 0 });
    expect(score({ budget: add }, { unselectedBudgetOptions: [set] })).toEqual({ budget: 0, operation: 0 });
  });

  it("applies the grounded operation to the current amount and rejects a currency mismatch", () => {
    const { project } = projectContext();
    const operation = groundBudgetOperation("I can add $150");
    expect(operation?.operation).toBe("add");
    expect(operation && calculateBudgetChange(project, operation)?.amount_value).toBe(1950);
    expect(calculateBudgetChange(project, { operation: "subtract", amount: 200, currency: null }))
      .toMatchObject({ amount_value: 1600, budget_decrease: true });
    expect(calculateBudgetChange(project, { operation: "add", amount: 150, currency: "EUR" })).toBeNull();
    expect(calculateBudgetChange(project, { operation: "subtract", amount: 1900, currency: "USD" })).toBeNull();
  });

  it("moves the matching milestone and avoids creating it on another client's project", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    const right = judgeProjectUpdateFacts({
      facts: danaSanitized, context: projectContext(), sourceText: danaMessage, timeZone: cases.timeZone,
    }).decisions;
    expect(right).toContainEqual(expect.objectContaining({
      itemType: "update_subtask", targetTaskId: 1, newValue: expect.objectContaining({ deadline_date: "2026-12-14" }),
    }));
    expect(right).not.toContainEqual(expect.objectContaining({ itemType: "deadline_change" }));
    const wrong = judgeProjectUpdateFacts({
      facts: danaSanitized, context: projectContext(true), sourceText: danaMessage, timeZone: cases.timeZone,
    }).decisions;
    expect(wrong).toContainEqual(expect.objectContaining({ id: "client-mismatch", kind: "needs_review" }));
    expect(wrong).not.toContainEqual(expect.objectContaining({ itemType: "new_subtask" }));
  });

  it("uses the owner's date and names projects after the main deliverable", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    expect(resolveProjectUpdateDeadline({ deadlineText: "next Friday", timeZone: cases.timeZone }).deadline_date).toBe("2026-12-18");
    const result = normalizeProjectExtraction(
      "Mike from Urban Fit Gym. We need a website and Instagram templates. First website draft by Dec 20.",
      { title: "Social media content package", primary_deliverable: "Website", client_name: "Urban Fit Gym", deadline_text: "Dec 20" },
      [{ task_title: "Build website", client_name: "Urban Fit Gym", deadline_text: "" }], cases.timeZone
    );
    expect(result.project).toMatchObject({ title: "Urban Fit Gym — Website", deadline_text: "" });
    expect(result.tasks[0].deadline_text).toBe("2026-12-20");
  });

  it("uses the project-wide date when an OCR wrap splits the scope phrase", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    const tasks = [{ task_title: "Create the menu", client_name: "Example cafe", deadline_text: "" }];
    const metadata = { deadline_text: "end of month" };
    expect(normalizeProjectExtraction("Total €650; final\nfiles due by end of month.", metadata, tasks, cases.timeZone).project?.deadline_text)
      .toBe("2026-12-31");
    expect(normalizeProjectExtraction("האתר כולו צריך להיות מוכן בסוף החודש.", metadata, tasks, cases.timeZone).project?.deadline_text)
      .toBe("2026-12-31");
  });
});
