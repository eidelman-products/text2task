import type {
  ExistingProjectUpdateContext,
  JsonRecord,
} from "@/lib/project-updates/project-update-types";
import {
  normalizeProjectUpdateBudget,
  resolveProjectUpdateDeadline,
} from "@/lib/project-updates/project-update-field-normalizers";
import { resolveSubtaskReference } from "@/lib/project-updates/v2/project-update-subtask-reference.server";
import { parseDateOnly } from "@/lib/tasks/date-only";
import { parseDeadline } from "@/lib/tasks/parse-deadline";
import {
  calculateBudgetChange,
  deadlineEvidence,
  deadlineReschedule,
  groundBudgetOperation,
  matchDatedTask,
  type BudgetOperation,
} from "@/lib/project-updates/project-update-review-evidence";
import { detectProjectUpdateSender, matchProjectUpdateSender, normalizeIdentity, type SenderMismatch } from "@/lib/project-updates/project-update-sender";
import { getBudgetReviewTitle } from "@/lib/project-updates/budget-review-options";

import type {
  ProjectUpdateExtractedFacts,
  ProjectUpdateExtractedSubtaskFact,
  ProjectUpdateFactPriority,
  ProjectUpdateFactStatus,
  ProjectUpdateJudgeDecision,
  ProjectUpdateV2AnalysisSummary,
  ProjectUpdateV2JudgeResult,
} from "@/lib/project-updates/v2/project-update-facts.types";

type JudgeProjectUpdateInput = {
  facts: ProjectUpdateExtractedFacts;
  context: ExistingProjectUpdateContext;
  sourceText?: string;
  timeZone?: string;
  senderMismatch?: SenderMismatch | null;
};

export function judgeProjectUpdateFacts({
  facts,
  context,
  sourceText,
  timeZone,
  senderMismatch,
}: JudgeProjectUpdateInput): ProjectUpdateV2JudgeResult {
  const decisions: ProjectUpdateJudgeDecision[] = [];
  const dateOf = (deadlineText: string) => resolveProjectUpdateDeadline({ deadlineText, timeZone }).deadline_date;
  const reviewDates = sourceText ? deadlineEvidence(sourceText, dateOf) : null;
  const reviewQuotes = reviewDates?.ambiguous.map(item => item.quote) ?? [];
  const renames = sourceText ? explicitTaskRenames(sourceText, context) : new Map<number, string>();
  const existingDates = new Map<number, Array<{ date: string; quote: string }>>();
  const requestedDates = new Map<ProjectUpdateExtractedSubtaskFact, Array<{ date: string; quote: string }>>();
  for (const entry of reviewDates?.taskCandidates ?? []) {
    const known = matchDatedTask(context.subtasks, task => task.task_title ?? "", entry.quote);
    if (known) {
      existingDates.set(known.id, [...(existingDates.get(known.id) ?? []), entry]);
      continue;
    }
    const requested = deadlineReschedule.test(entry.quote) ? undefined :
      matchDatedTask(facts.requestedSubtasks, task => task.title, entry.quote, true);
    if (requested) requestedDates.set(requested, [...(requestedDates.get(requested) ?? []), entry]);
    else reviewQuotes.push(entry.quote);
  }
  const uniqueDate = (entries?: Array<{ date: string; quote: string }>) => {
    if (!entries?.length) return null;
    if (new Set(entries.map(entry => entry.date)).size === 1) return entries[0].date;
    reviewQuotes.push(...entries.map(entry => entry.quote));
    return null;
  };

  if (sourceText) {
    const mismatch = senderMismatch === undefined
      ? matchProjectUpdateSender(detectProjectUpdateSender(facts.sender, sourceText), context) : senderMismatch;
    if (mismatch) {
      const current = context.project.title ?? mismatch.expectedOrganization ?? "this project";
      const identified = mismatch.matchedClient;
      if (identified) {
        const contact = mismatch.name ? `${mismatch.name} may be writing for ` : "This may be from ";
        const project = identified.projectTitle ? `, linked to “${identified.projectTitle}”` : "";
        decisions.push(reviewRequired("client-mismatch", "Client mismatch",
          `${contact}${identified.name}${project}. Check that this update is for “${current}” before saving.`, "client_identity"));
      } else {
        const sender = [mismatch.name, mismatch.organization].filter(Boolean).join(" — ");
        decisions.push(reviewRequired("client-mismatch", "Check the sender",
          `This may be from ${sender}. Check that this update is for “${current}” before saving.`, "client_identity"));
      }
    }
  }

  facts.requestedSubtasks.forEach((subtask, index) => {
    if (sourceText && /\b(?:keep|leave)\b[^.!?]{0,100}\b(?:as[- ]is|as (?:it is|they are)|unchanged)\b|תשאירו[^.!?]{0,70}כמו/iu.test(subtask.title)) return;
    if ([...renames.values()].some(title => normalizeIdentity(title) === normalizeIdentity(subtask.title))) return;
    const taskDeadline = reviewDates ? uniqueDate(requestedDates.get(subtask)) : subtask.deadlineText;
    const decision = judgeRequestedSubtask({
      subtask: { ...subtask, deadlineText: taskDeadline },
      context,
      index,
    });
    const modelDate = reviewDates && subtask.deadlineText ? dateOf(subtask.deadlineText) : null;
    // A date-only move is handled once by the grounded deadline decision below.
    // Don't also propose creating the mentioned task or warn about a duplicate.
    const move = modelDate && reviewDates && [...reviewDates.taskCandidates, ...reviewDates.ambiguous,
      ...(reviewDates.project ? [reviewDates.project] : [])].some(item =>
      item.date === modelDate && deadlineReschedule.test(item.quote));
    if (move && !subtask.status && !subtask.amount && !subtask.priority) return;
    if (!(move && decision.itemType === "new_subtask")) decisions.push(decision);
  });

  for (const [taskId, entries] of existingDates) {
    const date = uniqueDate(entries);
    const task = findSubtaskById(context.subtasks, taskId);
    if (!date || !task || task.deadline_date === date) continue;
    const existing = decisions.find(decision => decision.targetTaskId === taskId && decision.kind === "apply");
    if (existing) {
      existing.newValue = { ...existing.newValue, deadline_text: date, deadline_date: date };
      existing.oldValue = { ...existing.oldValue, deadline_date: task.deadline_date };
      existing.description = entries[0].quote;
    } else {
      decisions.push({
        ...reviewRequired(`milestone-deadline-${taskId}`, `Move ${task.task_title} to ${date}`, entries[0].quote, "deadline_text"),
        kind: "apply", itemType: "update_subtask", reviewLabel: "Apply", targetTaskId: taskId,
        oldValue: { existing_title: task.task_title, deadline_date: task.deadline_date },
        newValue: { deadline_text: date, deadline_date: date },
      });
    }
  }

  for (const [taskId, title] of renames) {
    const task = findSubtaskById(context.subtasks, taskId);
    if (!task || task.task_title === title) continue;
    const existing = decisions.find(decision => decision.targetTaskId === taskId && decision.kind === "apply");
    const rename = { task_title: title, rename_requested: true };
    if (existing) {
      existing.title = `Rename ${task.task_title ?? "task"} to ${title}`;
      existing.newValue = { ...existing.newValue, ...rename };
      continue;
    }
    decisions.push({
      ...reviewRequired(`rename-task-${taskId}`, `Rename ${task.task_title ?? "task"} to ${title}`, "", "task_title"),
      kind: "apply", itemType: "update_subtask", reviewLabel: "Apply", targetTaskId: taskId,
      oldValue: { existing_title: task.task_title }, newValue: rename,
    });
  }

  const deadlineDecision = judgeProjectDeadlineChange({
    deadlineText: sourceText ? (reviewDates ? reviewDates.project?.date ?? null : null) : facts.projectChanges.deadlineText,
    context,
  });

  if (deadlineDecision) {
    if (reviewDates?.project) deadlineDecision.description = reviewDates.project.quote;
    decisions.push(deadlineDecision);
  }
  const modelQuote = facts.deadlineReview?.sourceQuote;
  if (sourceText && reviewDates && !reviewDates.project && !reviewDates.taskCandidates.length &&
      modelQuote && sourceText.includes(modelQuote)) reviewQuotes.push(modelQuote);
  if (reviewQuotes.length) {
    decisions.push(reviewRequired("deadline-scope-review", "Please check the deadline",
      [...new Set(reviewQuotes)].map(quote => `“${quote}”`).join("\n"), "deadline_text"));
  }

  const operation = sourceText ? groundBudgetOperation(sourceText) : null;
  const modelOperation = facts.projectChanges.budgetOperation;
  const amountDecision = sourceText ? operation && judgeBudgetOperation(operation, context, modelOperation) : judgeProjectAmountChange({
    amount: facts.projectChanges.amount,
    context,
  });

  if (amountDecision) {
    decisions.push(amountDecision);
  } else if (sourceText && (operation || facts.projectChanges.budgetOperation || facts.projectChanges.amount)) {
    decisions.push(reviewRequired("budget-review", "Please check the budget",
      "Verify the amount, currency, and whether the client requested a change or a new total.", "amount"));
  }

  const priorityDecision = judgeProjectPriorityChange({
    priority: facts.projectChanges.priority,
    context,
  });

  if (priorityDecision) {
    decisions.push(priorityDecision);
  }

  const statusDecision = judgeProjectStatusChange({
    status: facts.projectChanges.status,
    context,
  });

  if (statusDecision) {
    decisions.push(statusDecision);
  }

  const clientDecision = judgeClientChanges({
    facts,
    context,
  });

  if (clientDecision) {
    decisions.push(clientDecision);
  }


  if (decisions.length === 0) {
    decisions.push({
      id: "no-action-1",
      kind: "no_change",
      itemType: "no_action",
      title: "No new project changes found",
      description:
        "Text2Task did not find a clear update that changes this project.",
      targetTaskId: null,
      targetField: null,
      oldValue: null,
      newValue: null,
      confidence: facts.confidence,
      reason:
        "The extracted update did not include requested work, project changes, client changes, or useful notes.",
      reviewLabel: "No change",
    });
  }

  return {
    summary: buildJudgeSummary(decisions),
    decisions,
  };
}

function reviewRequired(id: string, title: string, description: string, targetField: string): ProjectUpdateJudgeDecision {
  return {
    id, kind: "needs_review", itemType: "needs_review", title, description, targetField,
    targetTaskId: null, oldValue: null, newValue: null, confidence: null,
    reason: null, reviewLabel: "Needs review",
  };
}

function judgeBudgetOperation(
  operation: BudgetOperation,
  context: ExistingProjectUpdateContext,
  modelOperation?: BudgetOperation | null,
): ProjectUpdateJudgeDecision | null {
  const newValue = calculateBudgetChange(context.project, operation);
  const alternative = modelOperation && modelOperation.operation !== operation.operation
    ? calculateBudgetChange(context.project, { ...operation, operation: modelOperation.operation })
    : null;
  if (!newValue || (modelOperation && modelOperation.operation !== operation.operation && !alternative)) return null;
  const oldValue = {
    amount: context.project.amount,
    amount_value: context.project.amount_value,
    currency_code: context.project.currency_code,
  };
  if (alternative) {
    return {
      ...reviewRequired("project-budget", "Choose the intended budget change", operation.sourceQuote ?? "", "amount"),
      kind: "apply", itemType: "budget_change", oldValue,
      newValue: { budget_options: [newValue, alternative] },
    };
  }
  const unchanged = newValue.amount_value === context.project.amount_value &&
    newValue.currency_code === context.project.currency_code;
  const modelAgrees = modelOperation?.operation === operation.operation &&
    modelOperation.amount === operation.amount &&
    (!modelOperation.currency || modelOperation.currency === newValue.currency_code);
  const preselect = operation.operation === "set"
    ? !newValue.budget_decrease && (!modelOperation || modelAgrees)
    : modelAgrees;
  return {
    id: "project-budget", kind: unchanged ? "no_change" : "apply",
    itemType: unchanged ? "no_action" : "budget_change",
    title: unchanged ? "Budget already matches this project" : getBudgetReviewTitle(oldValue, newValue),
    description: operation.sourceQuote ?? null,
    targetTaskId: null, targetField: "amount",
    oldValue,
    newValue: preselect ? { ...newValue, review_preselect: true } : newValue,
    confidence: 0.9, reason: null,
    reviewLabel: unchanged ? "No change" : "Apply",
  };
}

function findSubtaskById(
  subtasks: ExistingProjectUpdateContext["subtasks"],
  taskId: number
) {
  return subtasks.find((subtask) => Number(subtask.id) === taskId) ?? null;
}

function explicitTaskRenames(source: string, context: ExistingProjectUpdateContext) {
  const renames = new Map<number, string>();
  const pattern = /(?:^|[\n.!?;])\s*(?:please\s+)?(?:rename|change the (?:name|title) of)\s+(.{1,180}?)\s+to\s+([^\n.!?;]{1,240})(?=$|[\n.!?;])/giu;
  const hebrew = /(?:^|[\n.!?;])\s*(?:בבקשה\s+)?(?:שנו|שנה|תשנו)\s+(?:את\s+)?שם\s+(.{1,180}?)\s+ל[־-]?\s*([^\n.!?;]{1,240})(?=$|[\n.!?;])/gu;
  const unquote = (value: string) => value.trim().replace(/^["'“”׳״]+|["'“”׳״]+$/gu, "").trim();
  for (const match of [...source.matchAll(pattern), ...source.matchAll(hebrew)]) {
    const proposed = unquote(match[2]);
    if (!proposed || /\b(?:and (?:move|mark|update)|or)\b| או /iu.test(proposed)) continue;
    const reference = resolveSubtaskReference({ candidateTitle: unquote(match[1]), subtasks: context.subtasks });
    if (reference.outcome === "confident_match") renames.set(reference.targetTaskId, proposed);
  }
  return renames;
}

/**
 * Project Update V2 subtask matching:
 *
 * Identity resolution (is this extracted reference the same deliverable as
 * an existing subtask?) is fully delegated to resolveSubtaskReference,
 * which never receives or trusts a client/AI-supplied id -- it only reads
 * project-owned subtask ids from `context.subtasks`.
 *
 * This function is only responsible for turning that resolution, plus the
 * extracted fact's own fields (status, deadline, amount, priority), into
 * the correct ProjectUpdateJudgeDecision.
 *
 * A claimed-complete/approved fact (subtask.status === "Done") is treated
 * specially: unless the reference is confidently identified, it must never
 * become a brand-new subtask that is already marked Done. A client does
 * not report brand-new work as already finished, so an unmatched
 * completion claim always needs human review instead.
 */
function judgeRequestedSubtask({
  subtask,
  context,
  index,
}: {
  subtask: ProjectUpdateExtractedSubtaskFact;
  context: ExistingProjectUpdateContext;
  index: number;
}): ProjectUpdateJudgeDecision {
  const title = cleanTitle(subtask.title);
  const isCompletionFact = subtask.status === "Done";
  const decisionId = `subtask-${index + 1}`;

  const resolution = resolveSubtaskReference({
    candidateTitle: title,
    subtasks: context.subtasks,
  });

  if (resolution.outcome === "confident_match") {
    const matchedSubtask = findSubtaskById(
      context.subtasks,
      resolution.targetTaskId
    );
    const existingTitle = matchedSubtask?.task_title?.trim() || title;

    if (isCompletionFact) {
      const existingStatus = normalizeStatus(matchedSubtask?.status ?? null);

      if (existingStatus === "Done") {
        return {
          id: decisionId,
          kind: "no_change",
          itemType: "no_action",
          title: "Subtask is already Done",
          description:
            "The client approved or completed this deliverable, and the matching subtask is already marked Done.",
          targetTaskId: resolution.targetTaskId,
          targetField: "status",
          oldValue: {
            existing_task_id: resolution.targetTaskId,
            existing_title: existingTitle,
            status: matchedSubtask?.status ?? null,
          },
          newValue: {
            status: "Done",
          },
          confidence: resolution.confidenceScore,
          reason: resolution.reason,
          reviewLabel: "No change",
        };
      }

      const gate = evaluateSubtaskCompletionGate(subtask);

      if (!gate.passesGate) {
        return {
          id: decisionId,
          kind: "needs_review",
          itemType: "needs_review",
          title: `Review before marking ${existingTitle} as Done`,
          description: buildCompletionConflictDescription({
            completedEvidence: gate.completedEvidence,
            incompleteEvidence: gate.incompleteEvidence,
            fallbackDescription: subtask.description,
          }),
          targetTaskId: resolution.targetTaskId,
          targetField: "status",
          oldValue: {
            existing_task_id: resolution.targetTaskId,
            existing_title: existingTitle,
            status: matchedSubtask?.status ?? null,
          },
          newValue: {
            status: "Done",
            completed_evidence: gate.completedEvidence,
            incomplete_evidence: gate.incompleteEvidence,
          },
          confidence: resolution.confidenceScore,
          reason: buildCompletionGateReason(gate, subtask.completionScope),
          reviewLabel: "Needs review",
        };
      }

      return {
        id: decisionId,
        kind: "apply",
        itemType: "update_subtask",
        title: `Mark ${existingTitle} as Done`,
        description:
          subtask.description ||
          "Client approval or completion language matches this existing subtask.",
        targetTaskId: resolution.targetTaskId,
        targetField: "status",
        oldValue: {
          existing_task_id: resolution.targetTaskId,
          existing_title: existingTitle,
          status: matchedSubtask?.status ?? null,
        },
        newValue: {
          status: "Done",
        },
        confidence: resolution.confidenceScore,
        reason: resolution.reason,
        reviewLabel: "Apply",
      };
    }

    const newValue = compactRecord({
      deadline_text: subtask.deadlineText,
      amount: subtask.amount,
      priority: subtask.priority,
      status: subtask.status,
    });

    if (Object.keys(newValue).length === 0) {
      return {
        id: decisionId,
        kind: "no_change",
        itemType: "no_action",
        title: "This task already exists",
        description:
          "Text2Task found this requested work already in the project, so it will not create another subtask.",
        targetTaskId: resolution.targetTaskId,
        targetField: "task_title",
        oldValue: {
          existing_task_id: resolution.targetTaskId,
          existing_title: existingTitle,
        },
        newValue: null,
        confidence: resolution.confidenceScore,
        reason: resolution.reason,
        reviewLabel: "Already exists",
      };
    }

    return {
      id: decisionId,
      kind: "apply",
      itemType: "update_subtask",
      title: existingTitle,
      description:
        subtask.description ||
        `Client requested an update to existing subtask: ${existingTitle}.`,
      targetTaskId: resolution.targetTaskId,
      targetField: subtask.deadlineText ? "deadline_text" : subtask.status ? "status" : subtask.priority ? "priority" : "amount",
      oldValue: {
        existing_task_id: resolution.targetTaskId,
        existing_title: existingTitle,
      },
      newValue,
      confidence: resolution.confidenceScore,
      reason: resolution.reason,
      reviewLabel: "Apply",
    };
  }

  if (resolution.outcome === "ambiguous_match") {
    const bestCandidate =
      resolution.bestCandidateTaskId !== null
        ? findSubtaskById(context.subtasks, resolution.bestCandidateTaskId)
        : null;

    return {
      id: decisionId,
      kind: "needs_review",
      itemType: "needs_review",
      title: isCompletionFact
        ? `Review before marking "${title}" as Done`
        : `Review before creating "${title}"`,
      description: isCompletionFact
        ? "The client referenced a deliverable as approved or complete, but Text2Task could not confidently identify a single matching subtask. Review before applying."
        : "Text2Task found a possible related subtask but is not confident enough to update it automatically. Review before applying.",
      targetTaskId: resolution.bestCandidateTaskId,
      targetField: "task_title",
      oldValue: resolution.bestCandidateTaskId
        ? {
            existing_task_id: resolution.bestCandidateTaskId,
            existing_title: bestCandidate?.task_title ?? null,
          }
        : null,
      newValue: {
        proposed_title: title,
        status: subtask.status,
      },
      confidence: resolution.confidenceScore,
      reason: resolution.reason,
      reviewLabel: "Needs review",
    };
  }

  // resolution.outcome === "no_match"
  if (isCompletionFact) {
    return {
      id: decisionId,
      kind: "needs_review",
      itemType: "needs_review",
      title: `Review before marking "${title}" as Done`,
      description:
        "The client referenced a deliverable as approved or complete, but Text2Task could not find a matching existing subtask. A claimed-complete item with no confident match is not safe to create as new, already-finished work.",
      targetTaskId: null,
      targetField: "task_title",
      oldValue: null,
      newValue: {
        proposed_title: title,
        status: subtask.status,
      },
      confidence: null,
      reason: resolution.reason,
      reviewLabel: "Needs review",
    };
  }

  return {
    id: decisionId,
    kind: "apply",
    itemType: "new_subtask",
    title,
    description:
      subtask.description || "Client requested this additional work item.",
    targetTaskId: null,
    targetField: "task_title",
    oldValue: null,
    newValue: compactRecord({
      task_title: title,
      deadline_text: subtask.deadlineText,
      amount: subtask.amount,
      priority: subtask.priority || "Medium",
      status: subtask.status || "New",
    }),
    confidence: 0.9,
    reason:
      "This requested work item does not match an existing subtask in the project.",
    reviewLabel: "Apply",
  };
}

/**
 * The authoritative deterministic gate for auto-applying a Done status
 * update to an existing subtask. A proposed Done only becomes an automatic
 * "apply" decision when the evidence clearly and exclusively supports full
 * completion. Conflict is derived from the evidence arrays themselves, not
 * trusted from any model-reported boolean -- an inconsistent
 * completionScope never overrides what the arrays actually contain.
 */
function evaluateSubtaskCompletionGate(subtask: ProjectUpdateExtractedSubtaskFact) {
  const completedEvidence = subtask.completedEvidence ?? [];
  const incompleteEvidence = subtask.incompleteEvidence ?? [];
  const hasConflict = completedEvidence.length > 0 && incompleteEvidence.length > 0;

  const passesGate =
    !hasConflict &&
    completedEvidence.length > 0 &&
    incompleteEvidence.length === 0 &&
    subtask.completionScope === "full";

  return { passesGate, hasConflict, completedEvidence, incompleteEvidence };
}

function buildCompletionConflictDescription({
  completedEvidence,
  incompleteEvidence,
  fallbackDescription,
}: {
  completedEvidence: string[];
  incompleteEvidence: string[];
  fallbackDescription: string | null;
}) {
  const parts: string[] = [];

  if (completedEvidence.length > 0) {
    parts.push(`Completed: ${completedEvidence.join("; ")}`);
  }

  if (incompleteEvidence.length > 0) {
    parts.push(`Still incomplete: ${incompleteEvidence.join("; ")}`);
  }

  if (parts.length > 0) {
    return parts.join(" ");
  }

  return (
    fallbackDescription ||
    "The client update did not include enough evidence to confirm this subtask is fully complete."
  );
}

function buildCompletionGateReason(
  gate: {
    hasConflict: boolean;
    completedEvidence: string[];
    incompleteEvidence: string[];
  },
  completionScope: string | null
) {
  if (gate.hasConflict) {
    return "The update contains both completed and still-incomplete evidence for this subtask, so it was not automatically marked Done.";
  }

  if (gate.completedEvidence.length === 0) {
    return "The update did not include a clear, source-grounded statement that this subtask is fully complete, so it was not automatically marked Done.";
  }

  if (completionScope !== "full") {
    return "The update indicates this subtask is not fully complete, so it was not automatically marked Done.";
  }

  return "This subtask's completion could not be automatically confirmed, so it was not marked Done.";
}

function judgeProjectDeadlineChange({
  deadlineText,
  context,
}: {
  deadlineText: string | null;
  context: ExistingProjectUpdateContext;
}): ProjectUpdateJudgeDecision | null {
  if (!deadlineText) return null;

  const requestedDeadline = resolveProjectUpdateDeadline({
    deadlineText,
    currentDeadlineDate: context.project.deadline_date,
  });
  const requestedDeadlineDate = requestedDeadline.deadline_date;
  const currentDeadlineDate = context.project.deadline_date?.trim() || null;

  if (requestedDeadlineDate) {
    if (
      currentDeadlineDate &&
      areSameDeadlineDate(currentDeadlineDate, requestedDeadlineDate)
    ) {
      return {
        id: "project-deadline",
        kind: "no_change",
        itemType: "no_action",
        title: "Deadline already matches this project",
        description:
          "The client mentioned the deadline, but it already matches the current project deadline.",
        targetTaskId: null,
        targetField: "deadline_text",
        oldValue: {
          deadline_text: context.project.deadline_text,
          deadline_date: context.project.deadline_date,
        },
        newValue: {
          deadline_text: requestedDeadline.deadline_text,
          deadline_date: requestedDeadlineDate,
        },
        confidence: 0.95,
        reason:
          "The requested deadline normalizes to the same date as the current project deadline.",
        reviewLabel: "No change",
      };
    }

    return {
      id: "project-deadline",
      kind: "apply",
      itemType: "deadline_change",
      title: `Update project deadline to ${deadlineText}`,
      description: "Client requested a project-wide deadline change.",
      targetTaskId: null,
      targetField: "deadline_text",
      oldValue: {
        deadline_text: context.project.deadline_text,
        deadline_date: context.project.deadline_date,
      },
      newValue: requestedDeadline,
      confidence: 0.9,
      reason:
        "The client update includes a project-wide deadline date that differs from the current project deadline date.",
      reviewLabel: "Apply",
    };
  }

  const currentDeadline =
    context.project.deadline_text || context.project.deadline_date || null;

  if (currentDeadline && areSameDeadlineValue(currentDeadline, deadlineText)) {
    return {
      id: "project-deadline",
      kind: "no_change",
      itemType: "no_action",
      title: "Deadline already matches this project",
      description:
        "The client mentioned the deadline, but it already matches the current project deadline.",
      targetTaskId: null,
      targetField: "deadline_text",
      oldValue: {
        deadline_text: context.project.deadline_text,
        deadline_date: context.project.deadline_date,
      },
      newValue: requestedDeadline,
      confidence: 0.95,
      reason:
        "The requested deadline normalizes to the same value as the current project deadline.",
      reviewLabel: "No change",
    };
  }

  return {
    id: "project-deadline",
    kind: "apply",
    itemType: "deadline_change",
    title: `Update project deadline to ${deadlineText}`,
    description: "Client requested a project-wide deadline change.",
    targetTaskId: null,
    targetField: "deadline_text",
    oldValue: {
      deadline_text: context.project.deadline_text,
      deadline_date: context.project.deadline_date,
    },
    newValue: requestedDeadline,
    confidence: 0.9,
    reason:
      "The client update includes a project-wide deadline that differs from the current project deadline.",
    reviewLabel: "Apply",
  };
}

function judgeProjectAmountChange({
  amount,
  context,
}: {
  amount: string | null;
  context: ExistingProjectUpdateContext;
}): ProjectUpdateJudgeDecision | null {
  if (!amount) return null;

  const normalizedBudget = normalizeProjectUpdateBudget({
    amountText: amount,
    existingCurrencyCode: context.project.currency_code,
    existingAmountText: context.project.amount,
  });
  const newValue = normalizedBudget ?? { amount };

  const currentAmount =
    context.project.amount ||
    (typeof context.project.amount_value === "number"
      ? String(context.project.amount_value)
      : null);

  if (currentAmount && areSameMoneyValue(currentAmount, amount)) {
    return {
      id: "project-budget",
      kind: "no_change",
      itemType: "no_action",
      title: "Budget already matches this project",
      description:
        "The client mentioned the budget, but it already matches the current project budget.",
      targetTaskId: null,
      targetField: "amount",
      oldValue: {
        amount: context.project.amount,
        amount_value: context.project.amount_value,
        currency_code: context.project.currency_code,
      },
      newValue,
      confidence: 0.95,
      reason:
        "The requested budget normalizes to the same value as the current project budget.",
      reviewLabel: "No change",
    };
  }

  return {
    id: "project-budget",
    kind: "apply",
    itemType: "budget_change",
    title: `Update project budget to ${amount}`,
    description: "Client requested a project-wide budget change.",
    targetTaskId: null,
    targetField: "amount",
    oldValue: {
      amount: context.project.amount,
      amount_value: context.project.amount_value,
      currency_code: context.project.currency_code,
    },
    newValue,
    confidence: 0.9,
    reason:
      "The client update includes a project-wide budget that differs from the current project budget.",
    reviewLabel: "Apply",
  };
}

function judgeProjectPriorityChange({
  priority,
  context,
}: {
  priority: ProjectUpdateFactPriority | null;
  context: ExistingProjectUpdateContext;
}): ProjectUpdateJudgeDecision | null {
  if (!priority) return null;

  const currentPriority = normalizePriority(context.project.priority);

  if (currentPriority && currentPriority === priority) {
    return {
      id: "project-priority",
      kind: "no_change",
      itemType: "no_action",
      title: "Priority already matches this project",
      description:
        "The client mentioned the priority, but the project already has this priority.",
      targetTaskId: null,
      targetField: "priority",
      oldValue: {
        priority: context.project.priority,
      },
      newValue: {
        priority,
      },
      confidence: 0.95,
      reason:
        "The requested priority is the same as the current project priority.",
      reviewLabel: "No change",
    };
  }

  return {
    id: "project-priority",
    kind: "apply",
    itemType: "priority_change",
    title: `Update project priority to ${priority}`,
    description: "Client requested a project-wide priority change.",
    targetTaskId: null,
    targetField: "priority",
    oldValue: {
      priority: context.project.priority,
    },
    newValue: {
      priority,
    },
    confidence: 0.9,
    reason:
      "The client update includes a project-wide priority that differs from the current project priority.",
    reviewLabel: "Apply",
  };
}

function judgeProjectStatusChange({
  status,
  context,
}: {
  status: ProjectUpdateFactStatus | null;
  context: ExistingProjectUpdateContext;
}): ProjectUpdateJudgeDecision | null {
  if (!status) return null;

  const currentStatus = normalizeStatus(context.project.status);

  if (currentStatus && currentStatus === status) {
    return {
      id: "project-status",
      kind: "no_change",
      itemType: "no_action",
      title: "Status already matches this project",
      description:
        "The client mentioned the status, but the project already has this status.",
      targetTaskId: null,
      targetField: "status",
      oldValue: {
        status: context.project.status,
      },
      newValue: {
        status,
      },
      confidence: 0.95,
      reason: "The requested status is the same as the current project status.",
      reviewLabel: "No change",
    };
  }

  return {
    id: "project-status",
    kind: "apply",
    itemType: "status_change",
    title: `Update project status to ${status}`,
    description: "Client requested a project-wide status change.",
    targetTaskId: null,
    targetField: "status",
    oldValue: {
      status: context.project.status,
    },
    newValue: {
      status,
    },
    confidence: 0.9,
    reason:
      "The client update includes a project-wide status that differs from the current project status.",
    reviewLabel: "Apply",
  };
}

function judgeClientChanges({
  facts,
  context,
}: {
  facts: ProjectUpdateExtractedFacts;
  context: ExistingProjectUpdateContext;
}): ProjectUpdateJudgeDecision | null {
  const nextClient = compactRecord({
    client_name: facts.clientChanges.clientName,
    contact_name: facts.clientChanges.contactName,
    phone: facts.clientChanges.phone,
    email: facts.clientChanges.email,
    notes: facts.clientChanges.notes,
  });

  if (Object.keys(nextClient).length === 0) {
    return null;
  }

  const currentClient = {
    client_name: context.project.client_name || context.client?.name || null,
    contact_name: context.project.contact_name || null,
    phone: context.client?.phone || null,
    email: context.client?.email || null,
    notes: context.client?.notes || null,
  };

  const changedFields = Object.entries(nextClient).filter(([key, value]) => {
    const currentValue = currentClient[key as keyof typeof currentClient];

    return !areSameLooseTextValue(currentValue, value);
  });

  if (changedFields.length === 0) {
    return null;
  }

  return {
    id: "client-details",
    kind: "apply",
    itemType: "client_detail_change",
    title: "Update client details",
    description: "The client update included client/contact information changes.",
    targetTaskId: null,
    targetField: "client_details",
    oldValue: currentClient,
    newValue: nextClient,
    confidence: 0.88,
    reason: "One or more extracted client details differ from the saved record.",
    reviewLabel: "Apply",
  };
}

function buildJudgeSummary(
  decisions: ProjectUpdateJudgeDecision[]
): ProjectUpdateV2AnalysisSummary {
  const applyCount = decisions.filter((decision) => decision.kind === "apply").length;
  const alreadyExistsCount = decisions.filter(
    (decision) => decision.kind === "already_exists"
  ).length;
  const noChangeCount = decisions.filter(
    (decision) => decision.kind === "no_change"
  ).length;
  const needsReviewCount = decisions.filter(
    (decision) => decision.kind === "needs_review"
  ).length;

  const parts = [
    applyCount > 0
      ? `${applyCount} ${applyCount === 1 ? "change" : "changes"} can be applied`
      : null,
    alreadyExistsCount > 0
      ? `${alreadyExistsCount} already ${alreadyExistsCount === 1 ? "exists" : "exist"}`
      : null,
    noChangeCount > 0
      ? `${noChangeCount} ${noChangeCount === 1 ? "thing already matches" : "things already match"}`
      : null,
    needsReviewCount > 0
      ? `${needsReviewCount} ${needsReviewCount === 1 ? "item needs" : "items need"} review`
      : null,
  ].filter(Boolean);

  const headline =
    parts.length > 0
      ? parts.join(", ")
      : "No new project changes found";

  return {
    headline,
    reasoning:
      "Text2Task extracted simple facts from the client update, then compared them against the existing project and subtasks.",
    riskLevel: needsReviewCount > 0 ? "medium" : "low",
    detectedChanges: buildDetectedChanges(decisions),
  };
}

function buildDetectedChanges(decisions: ProjectUpdateJudgeDecision[]) {
  const labels = new Set<string>();

  decisions.forEach((decision) => {
    if (decision.kind === "apply") {
      labels.add(decision.itemType);
      return;
    }

    if (decision.kind === "already_exists") {
      labels.add("already_exists");
      return;
    }

    if (decision.kind === "no_change") {
      labels.add("no_change");
      return;
    }

    if (decision.kind === "needs_review") {
      labels.add("needs_review");
    }
  });

  return Array.from(labels);
}

function compactRecord(record: Record<string, unknown>): JsonRecord {
  const compacted: JsonRecord = {};

  Object.entries(record).forEach(([key, value]) => {
    if (typeof value === "string") {
      const trimmed = value.trim();

      if (trimmed) {
        compacted[key] = trimmed;
      }

      return;
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      compacted[key] = value;
      return;
    }

    if (value !== null && value !== undefined) {
      compacted[key] = value;
    }
  });

  return compacted;
}

function cleanTitle(value: string) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.;]+$/g, "")
    .trim();
}

function normalizePriority(value: unknown): ProjectUpdateFactPriority | null {
  const normalized = normalizePlainText(value);

  if (normalized === "low") return "Low";
  if (normalized === "medium") return "Medium";
  if (normalized === "high") return "High";

  return null;
}

function normalizeStatus(value: unknown): ProjectUpdateFactStatus | null {
  const normalized = normalizePlainText(value).replace(/[_-]+/g, " ");

  if (normalized === "new") return "New";
  if (normalized === "in progress") return "In Progress";
  if (normalized === "review") return "Review";
  if (normalized === "urgent") return "Urgent";

  if (
    normalized === "done" ||
    normalized === "complete" ||
    normalized === "completed"
  ) {
    return "Done";
  }

  return null;
}

function areSameDeadlineValue(a: unknown, b: unknown) {
  const normalizedA = normalizeComparableDeadline(a);
  const normalizedB = normalizeComparableDeadline(b);

  if (!normalizedA || !normalizedB) return false;

  return normalizedA === normalizedB;
}

function areSameDeadlineDate(a: unknown, b: unknown) {
  const normalizedA = normalizeDeadlineDateKey(a);
  const normalizedB = normalizeDeadlineDateKey(b);

  if (!normalizedA || !normalizedB) return false;

  return normalizedA === normalizedB;
}

function areSameMoneyValue(a: unknown, b: unknown) {
  const normalizedA = normalizeMoneyishValue(a);
  const normalizedB = normalizeMoneyishValue(b);

  if (!normalizedA || !normalizedB) return false;

  return normalizedA === normalizedB;
}

function areSameLooseTextValue(a: unknown, b: unknown) {
  const normalizedA = normalizeComparableText(a);
  const normalizedB = normalizeComparableText(b);

  if (!normalizedA || !normalizedB) return false;

  return normalizedA === normalizedB;
}

function normalizePlainText(value: unknown) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizeComparableText(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeComparableDeadline(value: unknown) {
  return normalizeComparableText(value)
    .replace(/\bby\b/g, " ")
    .replace(/\bdue\b/g, " ")
    .replace(/\bdeadline\b/g, " ")
    .replace(/\bproject\b/g, " ")
    .replace(/\bmove\b/g, " ")
    .replace(/\bchange\b/g, " ")
    .replace(/\bupdate\b/g, " ")
    .replace(/\bto\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDeadlineDateKey(value: unknown) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  // Already-canonical case: a strict, validated YYYY-MM-DD DateOnly value
  // (this is what every real caller passes today — both
  // `context.project.deadline_date` and `resolveProjectUpdateDeadline`'s
  // result are already clean date-only strings).
  const alreadyCanonical = parseDateOnly(raw);
  if (alreadyCanonical) return alreadyCanonical;

  // Natural-language / other fallback: resolve via the same parser used
  // everywhere else in the app, which safely collapses to a DateOnly via
  // local Date getters — never `new Date(raw).toISOString().slice(0, 10)`,
  // which is UTC-naive and can misjudge the comparison at day boundaries.
  const parsed = parseDeadline(raw);
  if (parsed.deadlineDate) return parsed.deadlineDate;

  return "";
}

function normalizeMoneyishValue(value: unknown) {
  const raw = String(value || "").toLowerCase();

  const numeric = raw.match(/\d+(?:[.,]\d+)?/g)?.join("") || "";
  const currency =
    raw.includes("usd") || raw.includes("$")
      ? "usd"
      : raw.includes("eur") || raw.includes("€")
        ? "eur"
        : raw.includes("gbp") || raw.includes("£")
          ? "gbp"
          : "";

  if (!numeric) {
    return normalizeComparableText(raw);
  }

  return `${numeric}${currency}`;
}
