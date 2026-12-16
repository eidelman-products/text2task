import { describe, expect, it } from "vitest";

import { judgeProjectUpdateFacts } from "./project-update-judge.server";
import { detectProjectUpdateSender, resolveProjectUpdateSenderReview } from "@/lib/project-updates/project-update-sender";

import type {
  ExistingProjectUpdateContext,
} from "@/lib/project-updates/project-update-types";
import type {
  ProjectUpdateExtractedFacts,
  ProjectUpdateExtractedSubtaskFact,
} from "@/lib/project-updates/v2/project-update-facts.types";

type Subtask = ExistingProjectUpdateContext["subtasks"][number];

function buildSubtask(overrides: Partial<Subtask> & { id: number; task_title: string }): Subtask {
  return {
    project_id: "project-1",
    status: "New",
    priority: "Medium",
    deadline_text: null,
    deadline_date: null,
    amount: null,
    subtask_order: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

function buildContext(subtasks: Subtask[]): ExistingProjectUpdateContext {
  return {
    project: {
      id: "project-1",
      user_id: "user-1",
      client_id: null,
      title: "Test project",
      summary: null,
      client_name: "Acme",
      contact_name: null,
      amount: null,
      amount_value: null,
      currency_code: null,
      deadline_text: null,
      deadline_date: null,
      priority: null,
      priority_source: "unknown",
      status: null,
      created_at: null,
      updated_at: null,
    },
    client: null,
    subtasks,
  };
}

function buildSubtaskFact(
  overrides: Partial<ProjectUpdateExtractedSubtaskFact> & { title: string }
): ProjectUpdateExtractedSubtaskFact {
  return {
    description: null,
    deadlineText: null,
    amount: null,
    status: null,
    priority: null,
    completedEvidence: [],
    incompleteEvidence: [],
    completionScope: null,
    ...overrides,
  };
}

function buildFacts(
  requestedSubtasks: ProjectUpdateExtractedSubtaskFact[]
): ProjectUpdateExtractedFacts {
  return {
    summary: "test",
    requestedSubtasks,
    projectChanges: {
      deadlineText: null,
      amount: null,
      priority: null,
      status: null,
    },
    clientChanges: {
      clientName: null,
      contactName: null,
      phone: null,
      email: null,
      notes: null,
    },
    notes: [],
    confidence: 0.9,
  };
}

describe("source-grounded budget and deadline decisions", () => {
  it("flags the owner’s Dana-here update and names the other client and project without a model sender", async () => {
    const context = buildContext([]);
    Object.assign(context.project, { title: "Urban Fit Gym", client_name: "Urban Fit Gym", contact_name: "Mike" });
    const sourceText = "Hi! Dana here. Please add $135 to the budget for extra packaging stickers. Thanks!";
    const facts = buildFacts([buildSubtaskFact({ title: "Create extra packaging stickers" })]);
    const loadSenderDirectory = async () => [{ clientId: "bakery", organization: "Sweet Crumbs", contacts: ["Dana"],
      projectId: "brand", projectTitle: "Sweet Crumbs — Brand assets" }];
    const senderMismatch = await resolveProjectUpdateSenderReview({ context, loadSenderDirectory }, facts.sender, sourceText);
    const result = judgeProjectUpdateFacts({ facts, context, sourceText, senderMismatch });
    expect(result.decisions[0]).toMatchObject({ id: "client-mismatch", title: "Client mismatch", targetField: "client_identity",
      description: expect.stringMatching(/Dana.*Sweet Crumbs.*Brand assets.*Urban Fit Gym/) });
  });

  it.each([
    ["Quick note. Dana here. Please review the footer.", "Dana"],
    ["Please send an estimate. It's Dana.", "Dana"],
    ["Hello, this is Dana with a note.", "Dana"],
    ["Dana from Sweet Crumbs. Please review the footer.", "Dana"],
    ["Can you check the footer?\n- Dana", "Dana"],
    ["Please finish the footer. Thanks, Dana", "Dana"],
    ["Review the footer.\nDana", "Dana"],
    ["עוד הערה, זו דנה. תבדקו את המסמך.", "דנה"],
    ["כאן דנה לגבי הפרויקט", "דנה"],
    ["מדבר/ת דנה. אפשר לעדכן את המסמך?", "דנה"],
    ["מדבר דן. אפשר לעדכן את המסמך?", "דן"],
  ])("grounds sender in %s", (source, name) => {
    expect(detectProjectUpdateSender(null, source)).toMatchObject({ name });
  });

  it("warns softly for an unknown sender and ignores names mentioned as recipients or in quoted replies", () => {
    const context = buildContext([]);
    context.project.contact_name = "Mike";
    const judge = (sourceText: string) => judgeProjectUpdateFacts({ facts: buildFacts([]), context, sourceText }).decisions;
    expect(judge("Lena here. Please update the footer.")[0]).toMatchObject({ title: "Check the sender", targetField: "client_identity" });
    expect(judge("Please ask Dana to proof the footer.\n> Dana here."))
      .not.toContainEqual(expect.objectContaining({ targetField: "client_identity" }));
    expect(detectProjectUpdateSender({ name: "dana", organization: null }, "this is dana. Please proof the footer.")?.name).toBe("dana");
    expect(detectProjectUpdateSender({ name: "Dana", organization: null }, "Please ask Dana about the footer.")).toBeNull();
  });

  it("recognizes an exact business-name introduction as the business itself", async () => {
    const context = buildContext([]);
    Object.assign(context.project, { title: "Sweet Crumbs — Brand assets", client_name: "Sweet Crumbs", contact_name: "Dana" });
    const facts = buildFacts([]);
    const sourceText = "Sweet Crumbs here. Please move the final deadline for the entire project to next Friday. Logo concepts can stay where they are.";
    const result = judgeProjectUpdateFacts({ facts, context, sourceText });
    expect(result.decisions).not.toContainEqual(expect.objectContaining({ targetField: "client_identity" }));
    expect(result.decisions).toContainEqual(expect.objectContaining({ itemType: "deadline_change" }));

    const sender = await resolveProjectUpdateSenderReview({ context, loadSenderDirectory: async () => [
      { clientId: "gym", organization: "Urban Fit Gym", contacts: ["Mike"], projectId: "training", projectTitle: "Training site" },
    ] }, null, "Urban Fit Gym here. Please update the homepage.");
    expect(sender).toMatchObject({ name: null, organization: "Urban Fit Gym",
      matchedClient: { name: "Urban Fit Gym", projectTitle: "Training site" } });
  });

  it("preserves the full existing title for deadline and status edits", () => {
    const context = buildContext([buildSubtask({ id: 12, task_title: "Create 2-3 logo concepts" })]);
    const cases = [
      { sourceText: "move the logo concepts to Monday", fact: { deadlineText: "Monday" }, changed: "deadline_date" },
      { sourceText: "Move the logo concepts into review", fact: { status: "Review" as const }, changed: "status" },
    ];
    for (const { sourceText, fact, changed } of cases) {
      const facts = buildFacts([buildSubtaskFact({ title: "Logo concepts", ...fact })]);
      const item = judgeProjectUpdateFacts({ facts, context, sourceText }).decisions.find(row => row.itemType === "update_subtask");
      expect(item?.oldValue?.existing_title).toBe("Create 2-3 logo concepts");
      expect(item?.newValue).toHaveProperty(changed);
      expect(item?.newValue).not.toHaveProperty("task_title");
    }
  });

  it("proposes an explicit rename for the matching existing task", () => {
    const context = buildContext([buildSubtask({ id: 12, task_title: "Create 2-3 logo concepts" })]);
    const facts = buildFacts([buildSubtaskFact({ title: "Brand sketches" })]);
    const result = judgeProjectUpdateFacts({ facts, context, sourceText: 'Please rename the logo concepts to "Brand sketches".' });
    expect(result.decisions).toMatchObject([{ itemType: "update_subtask", targetTaskId: 12,
      newValue: { task_title: "Brand sketches", rename_requested: true } }]);
  });

  it("offers the additive and absolute interpretations with the same source quote", () => {
    const context = buildContext([]);
    Object.assign(context.project, { amount: "950 USD", amount_value: 950, currency_code: "USD" });
    const facts = buildFacts([]);
    facts.projectChanges.budgetOperation = { operation: "set", amount: 135, currency: "USD" };
    const sourceText = "add $135";

    const result = judgeProjectUpdateFacts({ facts, context, sourceText });

    expect(result.decisions).toMatchObject([{
      itemType: "budget_change", description: sourceText,
      oldValue: { amount_value: 950 },
      newValue: { budget_options: [
        { budget_operation: "add", budget_operand: 135, amount_value: 1085 },
        { budget_operation: "set", budget_operand: 135, amount_value: 135 },
      ] },
    }]);
    expect(result.decisions[0].newValue).not.toHaveProperty("budget_choice");
    expect(result.decisions[0].newValue).not.toHaveProperty("review_preselect");
  });

  it("applies source-grounded intent when the model omits or agrees with the operation", () => {
    const context = buildContext([]);
    Object.assign(context.project, { amount: "950 USD", amount_value: 950, currency_code: "USD" });
    const facts = buildFacts([]);
    const sourceText = "The project budget can increase by $50";
    const judge = () => judgeProjectUpdateFacts({ facts, context, sourceText }).decisions[0];
    expect(judge().newValue).not.toHaveProperty("review_preselect");
    facts.projectChanges.budgetOperation = { operation: "add", amount: 50, currency: "USD" };
    expect(judge().newValue).toMatchObject({ budget_operation: "add", amount_value: 1000, review_preselect: true });
    facts.projectChanges.budgetOperation = { operation: "add", amount: 60, currency: "USD" };
    expect(judge().newValue).not.toHaveProperty("review_preselect");
  });

  it.each([
    ["Please subtract $50 from the budget", { operation: "subtract", amount: 50, currency: "USD" }, true],
    ["The new budget is $1,100", null, true],
    ["The new budget is $100", null, false],
  ] as const)("sets the default only for a safe operation: %s", (sourceText, operation, preselect) => {
    const context = buildContext([]);
    Object.assign(context.project, { amount: "950 USD", amount_value: 950, currency_code: "USD" });
    const facts = buildFacts([]);
    facts.projectChanges.budgetOperation = operation;
    const result = judgeProjectUpdateFacts({ facts, context, sourceText });
    const budget = result.decisions.find(decision => decision.itemType === "budget_change");
    expect(budget).toBeDefined();
    expect(Boolean(budget?.newValue?.review_preselect)).toBe(preselect);
  });

  it("moves a named Hebrew task with a source date and preserves a different project deadline", () => {
    const context = buildContext([buildSubtask({ id: 8, task_title: "בדיקת מסגרת" })]);
    const facts = buildFacts([buildSubtaskFact({ title: "בדיקת מסגרת", deadlineText: "2032-04-05" })]);
    facts.projectChanges.deadlineText = "2032-04-05";
    const result = judgeProjectUpdateFacts({ facts, context,
      sourceText: "תעבירו את בדיקת מסגרת ל־5 באפריל 2032. כל העבודה צריכה להסתיים ב־9 באפריל 2032." });
    expect(result.decisions.filter(item => item.kind === "apply")).toMatchObject([
      { itemType: "update_subtask", targetTaskId: 8, newValue: { deadline_date: "2032-04-05" } },
      { itemType: "deadline_change", newValue: { deadline_date: "2032-04-09" } },
    ]);
  });

  it("asks once about a partial reschedule instead of also suggesting a new task", () => {
    const context = buildContext([buildSubtask({ id: 8, task_title: "Board layout" }),
      buildSubtask({ id: 9, task_title: "Board materials" })]);
    const facts = buildFacts([buildSubtaskFact({ title: "Board", deadlineText: "April 5, 2032" })]);
    const { decisions } = judgeProjectUpdateFacts({ facts, context, sourceText: "Move the board to April 5, 2032." });
    expect(decisions).toMatchObject([{ kind: "needs_review", title: "Please check the deadline" }]);
  });

  it("updates a project with no tasks and keeps an explicit date intact", () => {
    const { decisions } = judgeProjectUpdateFacts({ facts: buildFacts([]), context: buildContext([]),
      sourceText: "Move the deadline to Friday, December 18, 2026." });
    expect(decisions).toMatchObject([{ kind: "apply", itemType: "deadline_change",
      newValue: { deadline_date: "2026-12-18" } }]);
  });

  it("names the other client from screenshot text without including the rest of the request", () => {
    const context = buildContext([]);
    context.project.title = "Urban Fit Gym";
    const result = judgeProjectUpdateFacts({ facts: buildFacts([]), context,
      sourceText: "Dana from Sweet Crumbs here 🍰 I can add $150 to the budget." });
    const warning = result.decisions.filter(item => item.targetField === "client_identity");
    expect(warning).toHaveLength(1);
    expect(warning[0].description).toMatch(/may be from Dana.*Sweet Crumbs.*Urban Fit Gym/);
    expect(warning[0].description).not.toContain("$150");
  });

  it("asks for review with the quote when a date cannot be assigned to one task", () => {
    const context = buildContext([buildSubtask({ id: 8, task_title: "Board layout" }),
      buildSubtask({ id: 9, task_title: "Board materials" })]);
    const result = judgeProjectUpdateFacts({ facts: buildFacts([]), context, sourceText: "Move the board work to April 5, 2032." });
    expect(result.decisions).toMatchObject([{
      kind: "needs_review", title: "Please check the deadline", description: "“Move the board work to April 5, 2032”",
    }]);
  });
});

describe("judgeProjectUpdateFacts - existing subtask matching", () => {
  it("exact completion: updates the existing subtask to Done", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Design downloadable business planning checklist",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Design downloadable business planning checklist",
        status: "Done",
        completedEvidence: ["the checklist is done"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("update_subtask");
    expect(decision.targetTaskId).toBe(1);
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("short distinctive reference: updates the existing subtask to Done, never creates a new one", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Create hero section for the new landing page",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Hero section",
        status: "Done",
        completedEvidence: ["the hero section is done"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.itemType).toBe("update_subtask");
    expect(decision.targetTaskId).toBe(1);
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("landing page reference: updates the only plausible landing-page task to Done", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Create landing page for the checklist",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Landing page",
        status: "Done",
        completedEvidence: ["the landing page is done"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.itemType).toBe("update_subtask");
    expect(decision.targetTaskId).toBe(1);
  });

  it("competing hero tasks: needs_review, no mutation target silently selected", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Create hero section for the homepage" }),
      buildSubtask({ id: 2, task_title: "Create hero section for the pricing page" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({ title: "Hero section", status: "Done" }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
    expect(decision.itemType).toBe("needs_review");
  });

  it("bathroom remodeling paraphrase: confident update only when evidence is sufficiently unique", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Create bathroom remodeling services section",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Bathroom remodeling section",
        status: "Done",
        completedEvidence: ["the bathroom remodeling section is done"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.itemType).toBe("update_subtask");
    expect(decision.targetTaskId).toBe(1);
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("clearly unrelated new work: creates a new_subtask", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Create hero section for the new landing page" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({ title: "Add View Our Recent Projects button" }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("new_subtask");
    expect(decision.targetTaskId).toBeNull();
  });

  it("unmatched completed work: needs_review, never a new_subtask marked Done", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Create hero section for the new landing page" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "The onboarding video",
        status: "Done",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
    expect(decision.itemType).not.toBe("new_subtask");
    expect(decision.itemType).toBe("needs_review");
  });

  it("partial completion: needs_review, existing task not marked Done, no new completed task", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Create 8 Instagram posts for the August social media campaign",
        status: "New",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({ title: "First 4 Instagram posts", status: "Done" }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
    expect(decision.itemType).not.toBe("new_subtask");
    // needs_review is never mutated by the apply route (it is rejected
    // fail-closed before the transactional RPC), so the existing task's
    // status can never be silently flipped to Done by this decision.
    expect(decision.itemType).toBe("needs_review");
  });

  it("mixed update: one confidently completed existing task and one genuinely new task", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Create hero section for the new landing page",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Hero section",
        status: "Done",
        completedEvidence: ["the hero section is done"],
        completionScope: "full",
      }),
      buildSubtaskFact({ title: "Add View Our Recent Projects button" }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });

    expect(result.decisions).toHaveLength(2);

    const updateDecision = result.decisions.find(
      (decision) => decision.itemType === "update_subtask"
    );
    const newDecision = result.decisions.find(
      (decision) => decision.itemType === "new_subtask"
    );

    expect(updateDecision?.targetTaskId).toBe(1);
    expect(newDecision?.targetTaskId).toBeNull();
  });

  it("re-analysis / idempotency: an already-Done match becomes no_change, not another task", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Design downloadable business planning checklist",
        status: "Done",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Design downloadable business planning checklist",
        status: "Done",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("no_change");
    expect(decision.itemType).toBe("no_action");
    expect(decision.itemType).not.toBe("new_subtask");
  });

  // Runtime regression fixtures recovered from the production database for
  // three real client updates (Cedar Lane Renovations, Summit Growth
  // Consulting, Harbor Fitness Studio), using the exact extracted facts and
  // exact existing subtask titles.

  it("Summit runtime regression: genuinely new work stays explicit new work, never duplicate_warning", () => {
    const context = buildContext([
      buildSubtask({
        id: 571,
        task_title: "Design a downloadable business planning checklist",
      }),
      buildSubtask({
        id: 572,
        task_title: "Create a landing page for the checklist",
      }),
      buildSubtask({
        id: 573,
        task_title: "Write a four-email follow-up sequence",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Add testimonial section to the landing page",
        status: "New",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("new_subtask");
    expect(decision.itemType).not.toBe("duplicate_warning");
    expect(decision.kind).not.toBe("no_change");
    expect(decision.targetTaskId).toBeNull();
    expect(decision.newValue).toMatchObject({
      task_title: "Add testimonial section to the landing page",
    });
  });

  it("Cedar runtime regression: marks the original hero task Done, never creates a new one", () => {
    const context = buildContext([
      buildSubtask({
        id: 566,
        task_title: "Create homepage hero section with a kitchen renovation image",
      }),
      buildSubtask({
        id: 567,
        task_title: "Create bathroom remodeling services section",
      }),
      buildSubtask({
        id: 568,
        task_title: "Add renovation project gallery with six photos",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Homepage hero section",
        status: "Done",
        completedEvidence: ["the homepage hero section is done"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.itemType).toBe("update_subtask");
    expect(decision.itemType).not.toBe("new_subtask");
    expect(decision.targetTaskId).toBe(566);
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("Harbor runtime regression: partial completion needs review, never a new completed task", () => {
    const context = buildContext([
      buildSubtask({
        id: 574,
        task_title: "Create 8 Instagram posts for the August campaign",
      }),
      buildSubtask({
        id: 575,
        task_title: "Design 4 Instagram story graphics for the August campaign",
      }),
      buildSubtask({
        id: 576,
        task_title: "Create 2 short promotional videos for the August campaign",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({ title: "First 4 Instagram posts", status: "Done" }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
    expect(decision.itemType).toBe("needs_review");
    expect(decision.itemType).not.toBe("new_subtask");
    expect(decision.itemType).not.toBe("update_subtask");
  });

  it("Harbor runtime regression: unrelated video-color work is applied as new work, never flagged for review", () => {
    const context = buildContext([
      buildSubtask({
        id: 574,
        task_title: "Create 8 Instagram posts for the August campaign",
      }),
      buildSubtask({
        id: 575,
        task_title: "Design 4 Instagram story graphics for the August campaign",
      }),
      buildSubtask({
        id: 576,
        task_title: "Create 2 short promotional videos for the August campaign",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Change background color of promotional video 1 to dark blue",
        status: "New",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("new_subtask");
    expect(decision.itemType).not.toBe("needs_review");
    expect(decision.targetTaskId).toBeNull();
  });

  it("Cedar runtime regression: unrelated gallery-button work is applied as new work, never flagged for review", () => {
    const context = buildContext([
      buildSubtask({
        id: 566,
        task_title: "Create homepage hero section with a kitchen renovation image",
      }),
      buildSubtask({
        id: 567,
        task_title: "Create bathroom remodeling services section",
      }),
      buildSubtask({
        id: 568,
        task_title: "Add renovation project gallery with six photos",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Add 'View Recent Projects' button below renovation gallery",
        status: "New",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("new_subtask");
    expect(decision.itemType).not.toBe("needs_review");
    expect(decision.targetTaskId).toBeNull();
  });
});

describe("judgeProjectUpdateFacts - completion evidence gate", () => {
  it("exact reproduction: mixed evidence on a confidently matched compound task routes to needs_review, never apply", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Design desktop and mobile landing page layouts",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Design desktop and mobile landing page layouts",
        description:
          "The desktop design is complete, and the mobile layout is still in progress.",
        status: "Done",
        completedEvidence: ["The desktop design is complete"],
        incompleteEvidence: ["the mobile layout is still in progress"],
        completionScope: "partial",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
    expect(decision.itemType).toBe("needs_review");
    expect(decision.kind).not.toBe("apply");
    // The evidence is still preserved for the reviewer, not discarded --
    // both as a readable description and as structured newValue arrays the
    // review UI can render as distinguishable lists.
    expect(decision.description).toContain("The desktop design is complete");
    expect(decision.description).toContain(
      "the mobile layout is still in progress"
    );
    expect(decision.newValue).toEqual({
      status: "Done",
      completed_evidence: ["The desktop design is complete"],
      incomplete_evidence: ["the mobile layout is still in progress"],
    });
  });

  it("both components complete: full scope with clean evidence auto-applies Done", () => {
    const context = buildContext([
      buildSubtask({
        id: 1,
        task_title: "Design desktop and mobile landing page layouts",
      }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Design desktop and mobile landing page layouts",
        status: "Done",
        completedEvidence: ["The desktop and mobile layouts are complete"],
        incompleteEvidence: [],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.itemType).toBe("update_subtask");
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("explicit partial completion: needs_review even with a confident title match", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Report" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Report",
        status: "Done",
        completedEvidence: ["the first section is finished"],
        incompleteEvidence: ["only the first section, the rest is pending"],
        completionScope: "partial",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
  });

  it("exception clause: needs_review", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Pricing page" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Pricing page",
        status: "Done",
        completedEvidence: ["the pricing page is complete"],
        incompleteEvidence: ["except for the FAQ section, which still needs to be added"],
        completionScope: "partial",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
  });

  it("approval pending: needs_review", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Draft" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Draft",
        status: "Done",
        completedEvidence: ["the draft is finished"],
        incompleteEvidence: ["waiting on the client's final approval"],
        completionScope: "partial",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
  });

  it("missing evidence on a proposed Done: needs_review, fails safe instead of auto-applying", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Homepage" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Homepage",
        status: "Done",
        completedEvidence: [],
        incompleteEvidence: [],
        completionScope: null,
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
  });

  it("one atomic full completion, decoupled from title-matching fuzziness: apply Done", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Send invoice" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Send invoice",
        status: "Done",
        completedEvidence: ["the invoice has been sent"],
        incompleteEvidence: [],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("apply");
    expect(decision.newValue).toEqual({ status: "Done" });
  });

  it("contradictory evidence with a self-reported full scope: still needs_review (evidence wins over self-reported scope)", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Onboarding flow" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Onboarding flow",
        status: "Done",
        completedEvidence: ["the onboarding flow is done"],
        incompleteEvidence: ["still needs QA testing"],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    expect(decision.kind).toBe("needs_review");
  });

  it("similarly named tasks cannot receive another task's completion evidence: ambiguous match still routes to needs_review regardless of evidence quality", () => {
    const context = buildContext([
      buildSubtask({ id: 1, task_title: "Create hero section for the homepage" }),
      buildSubtask({ id: 2, task_title: "Create hero section for the pricing page" }),
    ]);
    const facts = buildFacts([
      buildSubtaskFact({
        title: "Hero section",
        status: "Done",
        completedEvidence: ["the hero section is done"],
        incompleteEvidence: [],
        completionScope: "full",
      }),
    ]);

    const result = judgeProjectUpdateFacts({ facts, context });
    const [decision] = result.decisions;

    // Ambiguous title matching is decided before the completion-evidence
    // gate ever runs, so no candidate is silently mutated even though the
    // evidence itself was clean.
    expect(decision.kind).toBe("needs_review");
    expect(decision.kind).not.toBe("apply");
  });
});
