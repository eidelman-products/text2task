import type {
  JsonRecord,
  ProjectUpdateItemType,
} from "@/lib/project-updates/project-update-types";

/**
 * Project Update V2 principle:
 *
 * AI extracts facts only.
 * Code decides what is new, duplicated, unchanged, or applyable.
 *
 * This keeps Text updates and Screenshot updates consistent:
 * text -> facts -> judge -> suggested update plan
 * image -> transcription -> facts -> judge -> suggested update plan
 */

import type { BudgetOperation } from "../project-update-review-evidence";

export type ProjectUpdateV2SourceType = "text" | "image" | "client_share";

export type ProjectUpdateFactPriority = "Low" | "Medium" | "High";

export type ProjectUpdateFactStatus =
  | "New"
  | "In Progress"
  | "Review"
  | "Urgent"
  | "Done";

export type ProjectUpdateExtractedSubtaskFact = {
  /**
   * A client-requested deliverable or work item.
   * Example: "Add customer reviews section to homepage"
   */
  title: string;

  /**
   * Optional explanation from the original client update.
   * This should be short and factual, not a decision.
   */
  description: string | null;

  /**
   * Optional deadline that appears to belong to this specific deliverable.
   * Project-wide deadline belongs in projectChanges.deadlineText.
   */
  deadlineText: string | null;

  /**
   * Optional amount/budget that appears to belong to this specific deliverable.
   * Project-wide budget belongs in projectChanges.amount.
   */
  amount: string | null;

  /**
   * Optional status requested for this specific deliverable.
   */
  status: ProjectUpdateFactStatus | null;

  /**
   * Short, source-grounded excerpts from the client update supporting
   * completion of this deliverable (or the part of it being described).
   * Only meaningful when status is "Done". Always [] otherwise.
   */
  completedEvidence: string[];

  /**
   * Short, source-grounded excerpts from the client update showing part of
   * this same deliverable is NOT yet finished (remaining work, an
   * exception, a pending approval, a stated fraction). Always [] when
   * status is not "Done", or when nothing qualifies the completion claim.
   */
  incompleteEvidence: string[];

  /**
   * Whether the completion claim (if any) covers the whole deliverable.
   * null unless status is "Done". "unclear" is the fail-safe default when
   * evidence is missing or self-contradictory -- see
   * normalizeCompletionScope in project-update-facts.server.ts.
   */
  completionScope: "full" | "partial" | "unclear" | null;

  /**
   * Optional priority requested for this specific deliverable.
   */
  priority: ProjectUpdateFactPriority | null;
};

export type ProjectUpdateExtractedProjectChanges = {
  budgetOperation?: BudgetOperation | null;
  /**
   * Project-wide deadline mentioned in the update.
   * Example: "next Friday", "by May 10", "tomorrow by 6 PM".
   */
  deadlineText: string | null;

  /**
   * Project-wide budget/amount mentioned in the update.
   * Example: "$950", "950 USD".
   */
  amount: string | null;

  /**
   * Project-wide priority mentioned in the update.
   */
  priority: ProjectUpdateFactPriority | null;

  /**
   * Project-wide status mentioned in the update.
   */
  status: ProjectUpdateFactStatus | null;
};

export type ProjectUpdateExtractedClientChanges = {
  clientName: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
};

export type ProjectUpdateExtractedNoteFact = {
  note: string;
  scope: "project" | "client";
};

export type ProjectUpdateExtractedFacts = {
  sender?: { name: string | null; organization: string | null } | null;
  deadlineReview?: { sourceQuote: string } | null;
  /**
   * Short summary of the client update.
   * This is not the final Suggested Update Plan.
   */
  summary: string;

  /**
   * Facts about requested work/deliverables.
   */
  requestedSubtasks: ProjectUpdateExtractedSubtaskFact[];

  /**
   * Facts about project-level changes.
   */
  projectChanges: ProjectUpdateExtractedProjectChanges;

  /**
   * Facts about client/contact record changes.
   */
  clientChanges: ProjectUpdateExtractedClientChanges;

  /**
   * Useful notes/context that are not actual tasks.
   */
  notes: ProjectUpdateExtractedNoteFact[];

  /**
   * Optional extraction confidence.
   * The judge should not depend only on this.
   */
  confidence: number | null;
};

export type ProjectUpdateFactsExtractionInput = {
  rawInput: string;
  sourceType: ProjectUpdateV2SourceType;
};

export type ProjectUpdateFactsExtractionResult =
  | {
      ok: true;
      facts: ProjectUpdateExtractedFacts;
      normalizedRawInput: string;
    }
  | {
      ok: false;
      error: string;
      details?: unknown;
    };

export type ProjectUpdateJudgeDecisionKind =
  | "apply"
  | "already_exists"
  | "no_change"
  | "needs_review"
  | "ignore";

export type ProjectUpdateJudgeDecision = {
  id: string;
  kind: ProjectUpdateJudgeDecisionKind;

  /**
   * The final Project Update item type that will be saved to project_update_items.
   */
  itemType: ProjectUpdateItemType;

  title: string;
  description: string | null;

  targetTaskId: number | null;
  targetField: string | null;

  oldValue: JsonRecord | null;
  newValue: JsonRecord | null;

  confidence: number | null;
  reason: string | null;

  /**
   * User-facing category for review UI.
   */
  reviewLabel: "Apply" | "Already exists" | "No change" | "Needs review" | "Info";
};

export type ProjectUpdateV2AnalysisSummary = {
  headline: string;
  reasoning: string;
  riskLevel: "low" | "medium" | "high";
  detectedChanges: string[];
};

export type ProjectUpdateV2JudgeResult = {
  summary: ProjectUpdateV2AnalysisSummary;
  decisions: ProjectUpdateJudgeDecision[];
};

/**
 * Phase 6B: discriminated on sourceType so a client_share analysis
 * cannot be constructed without its required sourceShareMessageId, and
 * a normal text/image analysis cannot accidentally carry one --
 * sourceShareMessageId is typed `never` on that branch rather than
 * simply omitted, closing the TypeScript excess-property-checking gap
 * where an object literal's property is considered valid as long as SOME
 * union member declares it. rawInput for the client_share branch must be
 * the exact, unmodified share_messages.body the caller loaded
 * server-side -- see analyzeProjectUpdateV2's own persistence step,
 * which writes this value verbatim (never AI-normalized) to
 * project_updates.raw_input, matching the Phase 6A database trigger's
 * exact-equality requirement.
 */
export type ProjectUpdateV2AnalyzerInput =
  | {
      projectId: string;
      rawInput: string;
      sourceType: "text" | "image";
      sourceShareMessageId?: never;
    }
  | {
      projectId: string;
      rawInput: string;
      sourceType: "client_share";
      sourceShareMessageId: string;
    };

export type ProjectUpdateV2AnalyzerResult =
  | {
      ok: true;
      summary: ProjectUpdateV2AnalysisSummary;
      decisions: ProjectUpdateJudgeDecision[];
      normalizedRawInput: string;
    }
  | {
      ok: false;
      status: number;
      error: string;
      details?: unknown;
    };
