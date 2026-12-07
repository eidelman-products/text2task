"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Button, Card, Input, Select } from "@/app/components/ui/primitives";

import { parseDateOnly, formatDateOnlyForDisplay, parseStoredDeadline, formatCalendarDate } from "@/lib/tasks/date-only";
import { parseDeadline } from "@/lib/tasks/parse-deadline";
import { parseAmount } from "@/lib/tasks/parse-amount";
import { getBudgetReviewOptions, getBudgetReviewTitle } from "@/lib/project-updates/budget-review-options";
import { hasExplicitTaskRename } from "@/lib/project-updates/project-update-types";
import { DeadlineField } from "../deadline-field";
import type {
  JsonRecord,
  SuggestedProjectUpdateItem,
} from "./project-update-types";
import * as ui from "./project-update-ui-styles";
import {
  buildProjectUpdateReviewModel,
  getProjectUpdateItemLabel,
  getStringArrayValue,
  getStringValue,
  resolveProjectUpdateSummaryVariant,
  type ProjectUpdateReviewV2Props,
} from "./project-update-ui-types";

const NEEDS_REVIEW_CONTEXT_KEYS = [
  "existing_title",
  "existingTitle",
  "existing_task_title",
];

const STATUS_OPTIONS = ["New", "In Progress", "Review", "Urgent", "Done"];
const PRIORITY_OPTIONS = ["Low", "Medium", "High"];
const CLIENT_DETAIL_FIELDS = [
  {
    key: "client_name",
    label: "client name",
    keys: ["client_name", "clientName", "name"],
  },
  {
    key: "contact_name",
    label: "contact name",
    keys: ["contact_name", "contactName"],
  },
  {
    key: "email",
    label: "email",
    keys: ["email"],
  },
  {
    key: "phone",
    label: "phone",
    keys: ["phone"],
  },
  {
    key: "notes",
    label: "notes",
    keys: ["notes", "client_notes", "clientNotes"],
  },
] as const;

export default function ProjectUpdateReviewCard({
  form,
  isBusy,
  onToggleSuggestedItem,
  onUpdateSuggestedItemValue,
  manualTasks,
  onResolveDeadline,
}: ProjectUpdateReviewV2Props) {
  const reviewModel = buildProjectUpdateReviewModel(form);
  const selectedItemIds = new Set(form.selectedItemIds);
  const mismatch = reviewModel.needsReviewItems.find(item => item.target_field === "client_identity");
  const needsReview = reviewModel.needsReviewItems.filter(item => item.target_field !== "client_identity");
  const source = form.analysisResult?.update.raw_input ?? "";

  const handledCount =
    reviewModel.alreadyExistsItems.length + reviewModel.alreadyMatchesItems.length;

  return (
    <Card className="tt-round-b-stack">
      <Header
        title="Suggested update plan"
        text={
          form.analysisResult
            ? null
            : "Analyze the client update to see what should be saved."
        }
      />

      {!form.analysisResult && !form.isAnalyzing && !form.analysisError ? (
        <EmptyState
          icon="⚡"
          title="No update analyzed yet"
          text="Analyze the update to see what can be safely changed."
        />
      ) : null}

      {form.isAnalyzing ? (
        <EmptyState
          icon={<span style={ui.loadingSpinner} />}
          title="Analyzing update"
          text="Comparing the client update with the current project and subtasks."
        />
      ) : null}

      {!form.isAnalyzing && form.analysisError ? (
        <div style={ui.errorBox}>{form.analysisError}</div>
      ) : null}

      {!form.isAnalyzing && !form.analysisError && form.analysisResult ? (
        <div style={reviewBodyStyle}>
          {mismatch ? <div role="alert" className="tt-request-quote" dir="auto">{mismatch.description || mismatch.title}</div> : null}
          <CompactSummary
            readyItems={reviewModel.readyItems}
            selectedItemIds={selectedItemIds}
            handledCount={handledCount}
            needsReviewCount={needsReview.length}
          />

          {reviewModel.readyItems.length > 0 ? (
            <section style={readySectionStyle}>
              <div style={sectionHeaderStyle}>
                <div>
                  <h4 style={sectionTitleStyle}>
                    {getReadySectionTitle(reviewModel.readyItems)}
                  </h4>
                </div>

                <span style={countPillStyle}>{reviewModel.readyItems.length}</span>
              </div>

              <div style={readyListStyle}>
                {reviewModel.readyItems.map((item) => (
                  <ReadyUpdateRow
                    key={item.id}
                    item={item}
                    isSelected={selectedItemIds.has(item.id)}
                    editedValue={form.editedItemValues[item.id] || item.new_value || {}}
                    isBusy={isBusy || Boolean(form.applySuccessMessage)}
                    source={source}
                    onToggleSuggestedItem={onToggleSuggestedItem}
                    onUpdateSuggestedItemValue={onUpdateSuggestedItemValue}
                  />
                ))}
              </div>
            </section>
          ) : null}

          <NeedsReviewFindings items={needsReview} manualTasks={manualTasks} onResolveDeadline={onResolveDeadline} />
          {manualTasks?.length && onResolveDeadline ? <details>
            <summary className="tt-focus">Add a change manually</summary>
            <ManualDateReview tasks={manualTasks} onResolve={onResolveDeadline} />
          </details> : null}

          <SecondaryFindings
            alreadyExistsItems={reviewModel.alreadyExistsItems}
            alreadyMatchesItems={reviewModel.alreadyMatchesItems}
            hasReadyItems={reviewModel.readyItems.length > 0}
          />

          {reviewModel.totalVisibleCount === 0 ? (
            <EmptyState
              icon="✓"
              title="Nothing clear to apply"
              text="The update was analyzed, but Text2Task did not find a safe project change."
            />
          ) : null}

          {form.applyError ? <div style={ui.errorBox}>{form.applyError}</div> : null}

          {form.applySuccessMessage ? (
            <div style={ui.successBox}>{form.applySuccessMessage}</div>
          ) : null}

          {form.applyPlaceholderMessage ? (
            <div style={ui.successBox}>{form.applyPlaceholderMessage}</div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function Header({ title, text }: { title: string; text?: string | null }) {
  return (
    <div style={headerStyle}>
      <div>
        <h3 style={reviewTitleStyle}>{title}</h3>
        {text ? <p style={reviewTextStyle}>{text}</p> : null}
      </div>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div style={emptyStateStyle}>
      <div style={emptyIconStyle}>{icon}</div>
      <h4 style={emptyTitleStyle}>{title}</h4>
      <p style={emptyTextStyle}>{text}</p>
    </div>
  );
}

function CompactSummary({
  readyItems,
  selectedItemIds,
  handledCount,
  needsReviewCount,
}: {
  readyItems: SuggestedProjectUpdateItem[];
  selectedItemIds: Set<string>;
  handledCount: number;
  needsReviewCount: number;
}) {
  const readyCount = readyItems.length;
  const selectedReady = readyItems.filter((item) => selectedItemIds.has(item.id)).length;
  const noReady = readyCount === 0;
  const variant = resolveProjectUpdateSummaryVariant({
    readyCount,
    needsReviewCount,
  });
  const needsReview = variant === "needsReview";

  const title =
    variant === "needsReview"
      ? "Review required"
      : variant === "handled"
        ? "Everything is already handled"
        : "Ready to save";

  const subtitle =
    variant === "needsReview"
      ? `Text2Task found ${needsReviewCount} item${needsReviewCount === 1 ? "" : "s"} that could not be matched safely. Review ${needsReviewCount === 1 ? "it" : "them"} below before saving.`
      : variant === "handled"
        ? handledCount > 0
          ? `${handledCount} existing item${handledCount === 1 ? "" : "s"} detected. No duplicates will be created.`
          : "No new changes need to be saved."
        : getReadyHeroSubtitle(readyItems, selectedItemIds);

  return (
    <section className={ui.responsiveClassNames.reviewSummary} style={summaryRowStyle}>
      <div style={summaryLeftStyle}>
        <span
          style={
            needsReview
              ? summaryIconReviewStyle
              : noReady
                ? summaryIconDoneStyle
                : summaryIconReadyStyle
          }
        >
          {needsReview ? "!" : noReady ? "✓" : "→"}
        </span>

        <div style={{ minWidth: 0 }}>
          <h4 style={summaryTitleStyle}>{title}</h4>
          <p style={summaryTextStyle}>{subtitle}</p>
        </div>
      </div>

      {!noReady ? (
        <span style={summaryMetaPillStyle}>
          {selectedReady}/{readyCount} selected
        </span>
      ) : needsReview ? (
        <span style={summaryReviewPillStyle}>Needs review</span>
      ) : (
        <span style={summaryDonePillStyle}>Protected</span>
      )}
    </section>
  );
}

function ReadyUpdateRow({
  item,
  source,
  isSelected,
  editedValue,
  isBusy,
  onToggleSuggestedItem,
  onUpdateSuggestedItemValue,
}: {
  item: SuggestedProjectUpdateItem;
  source: string;
  isSelected: boolean;
  editedValue: JsonRecord;
  isBusy: boolean;
  onToggleSuggestedItem: (itemId: string) => void;
  onUpdateSuggestedItemValue: (
    itemId: string,
    field: string,
    value: string
  ) => void;
}) {
  const disabled = !isSelected || isBusy;
  const itemTypeLabel = getReadyItemTypeLabel(item);
  const budgetOptions = item.type === "budget_change" ? getBudgetReviewOptions(item.new_value) : null;
  const quote = getSourceQuote(item, source);

  if (budgetOptions) {
    const choice = editedValue.budget_choice;
    return (
      <article className="tt-update-change">
        <span className="tt-update-tag">{itemTypeLabel}</span>
        <fieldset disabled={isBusy}>
          <legend>{typeof choice === "string" && choice ? getBudgetReviewTitle(item.old_value, editedValue) : item.title}</legend>
          {quote ? <blockquote dir="auto">{quote}</blockquote> : item.description && <p dir="auto">{item.description}</p>}
          {budgetOptions.map(option => {
            const formatter = new Intl.NumberFormat("en-US", option.currency_code
              ? { style: "currency", currency: option.currency_code, minimumFractionDigits: 0, maximumFractionDigits: 2 }
              : { maximumFractionDigits: 2 });
            const operand = formatter.format(option.budget_operand);
            const total = formatter.format(option.amount_value);
            const operation = option.budget_operation;
            const label = operation === "set" ? `Set to ${total}` :
              `${operation === "add" ? "Add" : "Subtract"} ${operand} → ${total}`;
            return (
              <label key={operation} style={{ display: "block" }}>
                <input type="radio" name={`budget-${item.id}`} checked={choice === operation}
                  onChange={() => onUpdateSuggestedItemValue(item.id, "budget_choice", operation)} />
                {label}
              </label>
            );
          })}
          {choice ? <Button variant="text" size="sm" onClick={() => onUpdateSuggestedItemValue(item.id, "budget_choice", "")}>Clear choice</Button> : null}
        </fieldset>
      </article>
    );
  }

  const title = getProjectUpdateChangeTitle(item, editedValue);
  return (
    <article className="tt-update-change" data-selected={isSelected}>
      <div
        className={ui.responsiveClassNames.reviewItemHeader}
        style={readyItemHeaderStyle}
      >
        <div style={readyItemMainStyle}>
          <span className="tt-update-tag">{itemTypeLabel}</span>

          <h5 className="tt-heading" dir="auto">{item.type === "new_subtask"
            ? <>New task: <span>{title.slice("New task: ".length)}</span></>
            : title}</h5>
        </div>

        <label
          style={{
            ...selectedControlStyle,
            ...(isSelected ? selectedControlActiveStyle : selectedControlInactiveStyle),
          }}
        >
          <input
            type="checkbox"
            checked={isSelected}
            disabled={isBusy}
            onChange={() => onToggleSuggestedItem(item.id)}
            style={ui.checkbox}
            className="tt-focus"
          />
          <span>{isSelected ? "Will be saved" : "Not saved"}</span>
        </label>
      </div>
      {quote ? <blockquote dir="auto">{quote}</blockquote> : item.description && <p dir="auto">{item.description}</p>}

      <details style={detailsWrapStyle}>
        <summary style={detailsSummaryStyle}>Edit saved details</summary>

        <EditableFields
          item={item}
          editedValue={editedValue}
          disabled={disabled}
          onUpdate={(field, value) =>
            onUpdateSuggestedItemValue(item.id, field, value)
          }
        />
      </details>
    </article>
  );
}

export function getProjectUpdateChangeTitle(item: SuggestedProjectUpdateItem, proposed = item.new_value ?? {}) {
  if (item.type === "budget_change") return getBudgetReviewTitle(item.old_value, proposed);
  if (item.type === "new_subtask") return "New task: " + (getStringValue(proposed, ["task_title"]) || item.title);
  const nextDate = parseStoredDeadline(getStringValue(proposed, ["deadline_date", "deadline_text", "deadline"]));
  if (nextDate && (item.type === "deadline_change" || item.type === "update_subtask")) {
    const previous = parseStoredDeadline(getStringValue(item.old_value, ["deadline_date", "deadline_text", "deadline"]));
    const context = item.type === "deadline_change" ? "Project deadline" :
      getStringValue(item.old_value, ["existing_title", "task_title"]) || item.title;
    return `${context}: ${previous ? formatCalendarDate(previous, "short") : "No date"} → ${formatCalendarDate(nextDate, "short")}`;
  }
  return item.title;
}

function getSourceQuote(item: SuggestedProjectUpdateItem, source: string) {
  const clean = item.description?.trim();
  if (clean && (source.includes(clean) || (!source && item.type === "budget_change"))) return clean;
  const evidence = getStringValue(item.new_value, ["task_title", "deadline_text"]);
  return evidence?.length && evidence.length > 3
    ? source.split(/\r?\n|(?<=[.!?])\s+/u).find(line => line.toLowerCase().includes(evidence.toLowerCase()))?.trim()
    : undefined;
}

function EditableFields({
  item,
  editedValue,
  disabled,
  onUpdate,
}: {
  item: SuggestedProjectUpdateItem;
  editedValue: JsonRecord;
  disabled: boolean;
  onUpdate: (field: string, value: string) => void;
}) {
  if (item.type === "new_subtask" || item.type === "update_subtask") {
    const editableTitle = item.type === "new_subtask" || hasExplicitTaskRename(item.new_value);
    const title =
      (editableTitle && getStringValue(editedValue, ["task_title", "title", "name"])) ||
      getStringValue(item.old_value, ["existing_title"]) || item.title;
    const due = parseDateOnly(getStringValue(editedValue, ["deadline_date", "deadline_text"]));

    const status = getStringValue(editedValue, ["status"]) || "New";
    const priority = getStringValue(editedValue, ["priority"]) || "Medium";

    return (
      <div style={inlineEditStyle}>
        {due ? <ReadOnlyField label="Due date" value={formatDateOnlyForDisplay(due)} /> : null}
        {editableTitle ? <TextField label="Saved title" value={title} disabled={disabled}
          onChange={(value) => onUpdate("task_title", value)} /> : <ReadOnlyField label="Saved title" value={title} />}

        <div className={ui.responsiveClassNames.reviewFields} style={twoColumnStyle}>
          <SelectField
            label="Status"
            value={status}
            options={STATUS_OPTIONS}
            disabled={disabled}
            onChange={(value) => onUpdate("status", value)}
          />

          <SelectField
            label="Priority"
            value={priority}
            options={PRIORITY_OPTIONS}
            disabled={disabled}
            onChange={(value) => onUpdate("priority", value)}
          />
        </div>
      </div>
    );
  }

  if (item.type === "deadline_change") {
    // "Current deadline" is audit/history context: prefer the canonical
    // deadline_date when it resolves to a real calendar day, but never
    // discard the raw deadline_text provenance if it doesn't parse as a
    // strict YYYY-MM-DD value (see docs/TEXT2TASK_DATE_PICKER_MAPPING.md
    // §3.1 finding #3 and the locked product decision to preserve original
    // suggested/current text for audit history).
    const currentDeadlineRawText =
      getStringValue(item.old_value, ["deadline_text", "deadline", "value"]) ||
      "Not set";

    const currentDeadlineDateOnly =
      parseDateOnly(getStringValue(item.old_value, ["deadline_date"])) ??
      parseDateOnly(
        getStringValue(item.old_value, ["deadline_text", "deadline", "value"])
      );

    const current = currentDeadlineDateOnly
      ? formatDateOnlyForDisplay(currentDeadlineDateOnly)
      : currentDeadlineRawText;

    // The suggested value may already be a canonical date, or it may still
    // be natural-language AI-suggested text (e.g. "next Friday") that needs
    // resolving through the same safe parser used everywhere else before it
    // can be shown in the picker.
    const suggestedRawText =
      getStringValue(editedValue, ["deadline_text", "deadline", "value"]) || "";

    const suggestedDeadlineValue =
      parseDateOnly(suggestedRawText) ?? parseDeadline(suggestedRawText).deadlineDate;

    return (
      <div style={inlineEditStyle}>
        <div className={ui.responsiveClassNames.reviewFields} style={twoColumnStyle}>
          <ReadOnlyField label="Current deadline" value={current} />

          <DeadlineField
            value={suggestedDeadlineValue}
            disabled={disabled}
            label="Suggested deadline"
            onCommit={(nextDate) => {
              // The apply-time RPC (apply_project_update_transaction, via
              // lib/project-updates/project-update-apply.server.ts) requires
              // a non-empty deadline_text and re-derives deadline_date from
              // it server-side; it never reads a client-sent deadline_date
              // for this item type. Sending the canonical YYYY-MM-DD text
              // keeps deadline_text meaningful for provenance/display while
              // guaranteeing the server-side re-derivation resolves back to
              // exactly the picked day (parseDeadline's strict-date-only
              // branch is a lossless round trip for this shape). deadline_date
              // is also set to the same value so the edited item's own
              // shape stays consistent with the AI's newValue contract,
              // which documents both fields for deadline_change items.
              const nextText = nextDate ?? "";
              onUpdate("deadline_text", nextText);
              onUpdate("deadline_date", nextText);
            }}
          />
        </div>
      </div>
    );
  }

  if (item.type === "priority_change") {
    const current =
      getStringValue(item.old_value, ["priority", "value"]) || "Not set";

    const next =
      getStringValue(editedValue, ["priority", "value"]) || "Medium";

    return (
      <div style={inlineEditStyle}>
        <div className={ui.responsiveClassNames.reviewFields} style={twoColumnStyle}>
          <ReadOnlyField label="Current priority" value={current} />

          <SelectField
            label="Suggested priority"
            value={next}
            options={PRIORITY_OPTIONS}
            disabled={disabled}
            onChange={(value) => onUpdate("priority", value)}
          />
        </div>
      </div>
    );
  }

  if (item.type === "status_change") {
    const current =
      getStringValue(item.old_value, ["status", "value"]) || "Not set";

    const next = getStringValue(editedValue, ["status", "value"]) || "New";

    return (
      <div style={inlineEditStyle}>
        <div className={ui.responsiveClassNames.reviewFields} style={twoColumnStyle}>
          <ReadOnlyField label="Current status" value={current} />

          <SelectField
            label="Suggested status"
            value={next}
            options={STATUS_OPTIONS}
            disabled={disabled}
            onChange={(value) => onUpdate("status", value)}
          />
        </div>
      </div>
    );
  }

  if (item.type === "budget_change") {
    const current =
      getStringValue(item.old_value, ["amount", "budget", "price", "value"]) ||
      "Not set";

    const next =
      getStringValue(editedValue, ["amount", "budget", "price", "value"]) || "";
    const previous = item.old_value?.amount_value;
    const parsed = parseAmount(next);
    const currency = parsed.currencyCode || (typeof item.new_value?.currency_code === "string" ? item.new_value.currency_code : null);
    const proposed = parsed.amountValue;
    const formatter = currency && /^[A-Z]{3}$/.test(currency)
      ? new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 })
      : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
    const comparable = typeof previous === "number" && proposed !== null &&
      (!item.old_value?.currency_code || item.old_value.currency_code === currency);
    const difference = comparable ? proposed - previous : null;

    return (
      <div style={inlineEditStyle}>
        {difference !== null && proposed !== null && typeof previous === "number" ? (
          <p>
            {formatter.format(previous)} → {formatter.format(proposed)}
            {" (" + (difference >= 0 ? "+" : "−") + formatter.format(Math.abs(difference)) + ")"}
            {difference < 0 ? " · Select this change to confirm the decrease." : ""}
          </p>
        ) : null}
        <div className={ui.responsiveClassNames.reviewFields} style={twoColumnStyle}>
          <ReadOnlyField label="Current budget" value={current} />

          <TextField
            label="Suggested budget"
            value={next}
            disabled={disabled}
            onChange={(value) => onUpdate("amount", value)}
          />
        </div>
      </div>
    );
  }

  if (item.type === "client_detail_change") {
    const visibleFields = CLIENT_DETAIL_FIELDS.filter((field) =>
      hasClientDetailField(editedValue, field.keys) ||
      hasClientDetailField(item.new_value, field.keys)
    );

    if (visibleFields.length === 0) {
      return null;
    }

    return (
      <div style={inlineEditStyle}>
        {visibleFields.map((field) => {
          const current =
            getClientDetailStringValue(item.old_value, field.keys) || "Not set";
          const next =
            getClientDetailStringValue(editedValue, field.keys) ||
            getClientDetailStringValue(item.new_value, field.keys) ||
            "";

          return (
            <div
              key={field.key}
              className={ui.responsiveClassNames.reviewFields}
              style={twoColumnStyle}
            >
              <ReadOnlyField label={`Current ${field.label}`} value={current} />

              <TextField
                label={`Suggested ${field.label}`}
                value={next}
                disabled={disabled}
                onChange={(value) => onUpdate(field.key, value)}
              />
            </div>
          );
        })}
      </div>
    );
  }

  return null;
}

function hasClientDetailField(
  record: JsonRecord | null,
  keys: readonly string[]
) {
  if (!record) return false;

  return keys.some((key) => Object.prototype.hasOwnProperty.call(record, key));
}

function getClientDetailStringValue(
  record: JsonRecord | null,
  keys: ReadonlyArray<string>
) {
  return getStringValue(record, [...keys]);
}

function SecondaryFindings({
  alreadyExistsItems,
  alreadyMatchesItems,
  hasReadyItems,
}: {
  alreadyExistsItems: SuggestedProjectUpdateItem[];
  alreadyMatchesItems: SuggestedProjectUpdateItem[];
  hasReadyItems: boolean;
}) {
  const findings = [
    ...alreadyExistsItems.map((item) => ({
      id: item.id,
      title: formatSecondaryFindingTitle(getDuplicateFindingTitle(item)),
    })),
    ...alreadyMatchesItems.map((item) => ({
      id: item.id,
      title: formatSecondaryFindingTitle(cleanNoActionTitle(item.title)),
    })),
  ];

  if (findings.length === 0) {
    return null;
  }

  return (
    <section style={hasReadyItems ? handledSectionCompactStyle : handledSectionStyle}>
      <div style={handledHeaderStyle}>
        <div style={handledTitleGroupStyle}>
          <span style={handledIconStyle}>✓</span>

          <div>
            <h4 style={handledTitleStyle}>Already handled</h4>
            <p style={handledTextStyle}>
              {findings.length} existing item{findings.length === 1 ? "" : "s"}{" "}
              detected. These will not be duplicated.
            </p>
          </div>
        </div>

        <span style={handledCountStyle}>{findings.length}</span>
      </div>

      <div style={findingsListStyle}>
        {findings.map((finding) => (
          <div key={finding.id} style={findingRowStyle}>
            <span style={findingDotStyle}>✓</span>

            <div style={{ minWidth: 0 }}>
              <div style={findingTitleStyle}>{finding.title}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function NeedsReviewFindings({
  items,
  manualTasks,
  onResolveDeadline,
}: {
  items: SuggestedProjectUpdateItem[];
  manualTasks?: ProjectUpdateReviewV2Props["manualTasks"];
  onResolveDeadline?: ProjectUpdateReviewV2Props["onResolveDeadline"];
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section style={needsReviewSectionStyle}>
      <div style={needsReviewHeaderStyle}>
        <div style={needsReviewTitleGroupStyle}>
          <span style={needsReviewIconStyle}>!</span>

          <div>
            <h4 style={needsReviewTitleStyle}>Needs review</h4>
            <p style={needsReviewTextStyle}>
              Text2Task found a possible related task but couldn&apos;t safely
              decide on its own. These are not saved automatically.
            </p>
          </div>
        </div>

        <span style={needsReviewCountStyle}>{items.length}</span>
      </div>

      <div style={needsReviewListStyle}>
        {items.map((item) => {
          const nearestTaskTitle = getStringValue(
            item.old_value,
            NEEDS_REVIEW_CONTEXT_KEYS
          );
          const completedEvidence = getStringArrayValue(item.new_value, [
            "completed_evidence",
          ]);
          const incompleteEvidence = getStringArrayValue(item.new_value, [
            "incomplete_evidence",
          ]);
          const hasCompletionConflict =
            completedEvidence.length > 0 || incompleteEvidence.length > 0;
          const proposedStatus = getStringValue(item.new_value, ["status"]);

          return (
            <div key={item.id} style={needsReviewRowStyle}>
              <span style={needsReviewDotStyle}>!</span>

              <div style={{ minWidth: 0 }}>
                <div style={needsReviewItemTitleStyle}>{item.title}</div>

                {hasCompletionConflict ? (
                  <CompletionConflictEvidence
                    completedEvidence={completedEvidence}
                    incompleteEvidence={incompleteEvidence}
                    proposedStatus={proposedStatus}
                  />
                ) : item.description ? (
                  <p style={needsReviewReasonStyle}>{item.description}</p>
                ) : null}

                {nearestTaskTitle ? (
                  <p style={needsReviewReasonStyle}>
                    Nearest existing task: {nearestTaskTitle}
                  </p>
                ) : null}
                {manualTasks?.length && onResolveDeadline && item.target_field?.startsWith("deadline") ? <ManualDateReview
                  tasks={manualTasks} onResolve={(taskId, date) => onResolveDeadline(taskId, date, item.id)} /> : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ManualDateReview({ tasks, onResolve }: {
  tasks: { id: number; title: string }[];
  onResolve: (taskId: number, date: string) => Promise<void>;
}) {
  const [taskId, setTaskId] = useState("");
  const [date, setDate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function add() {
    setPending(true);
    setError("");
    try {
      await onResolve(Number(taskId), date);
      setDate("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add this change.");
    } finally { setPending(false); }
  }
  return <div className="tt-round-b-stack">
    <Select label="Task" value={taskId} onChange={event => setTaskId(event.target.value)}>
      <option value="">Choose a task</option>{tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
    </Select>
    <Input type="date" label="New due date" value={date} onChange={event => setDate(event.target.value)} />
    <Button variant="secondary" loading={pending} disabled={!taskId || !parseDateOnly(date)} onClick={() => void add()}>Add date change</Button>
    {error && <p role="alert" className="tt-round-b-error">{error}</p>}
  </div>;
}

function CompletionConflictEvidence({
  completedEvidence,
  incompleteEvidence,
  proposedStatus,
}: {
  completedEvidence: string[];
  incompleteEvidence: string[];
  proposedStatus: string | null;
}) {
  return (
    <div style={completionConflictBoxStyle}>
      <p style={completionConflictLabelStyle}>
        Partial or conflicting completion
        {proposedStatus ? ` — proposed: ${proposedStatus}` : ""}
      </p>

      {completedEvidence.length > 0 ? (
        <EvidenceGroup label="Completed" entries={completedEvidence} />
      ) : null}

      {incompleteEvidence.length > 0 ? (
        <EvidenceGroup label="Still incomplete" entries={incompleteEvidence} />
      ) : null}
    </div>
  );
}

function EvidenceGroup({
  label,
  entries,
}: {
  label: string;
  entries: string[];
}) {
  return (
    <div style={completionEvidenceGroupStyle}>
      <span style={completionEvidenceGroupLabelStyle}>{label}</span>
      <ul style={completionEvidenceListStyle}>
        {entries.map((entry, index) => (
          <li key={`${label}-${index}`} style={completionEvidenceItemStyle}>
            {entry}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TextField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label style={fieldStyle}>
      <span style={fieldLabelStyle}>{label}</span>
      <input
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        style={disabled ? inputDisabledStyle : inputStyle}
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label style={fieldStyle}>
      <span style={fieldLabelStyle}>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        style={disabled ? inputDisabledStyle : inputStyle}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div style={fieldStyle}>
      <span style={fieldLabelStyle}>{label}</span>
      <span style={readOnlyValueStyle}>{value}</span>
    </div>
  );
}

function getDuplicateFindingTitle(item: SuggestedProjectUpdateItem) {
  return (
    getStringValue(item.new_value, [
      "proposed_title",
      "proposedTitle",
      "task_title",
      "title",
    ]) ||
    getStringValue(item.old_value, [
      "existing_title",
      "existingTitle",
      "existing_task_title",
    ]) ||
    item.title
  );
}

function cleanNoActionTitle(value: string) {
  return value.replace(/^No action:\s*/i, "");
}

function formatSecondaryFindingTitle(title: string) {
  if (/^Priority already matches this project$/i.test(title)) {
    return "Project priority already matches";
  }

  if (/^Deadline already matches this project$/i.test(title)) {
    return "Project deadline already matches";
  }

  return title;
}

function getReadySectionTitle(items: SuggestedProjectUpdateItem[]) {
  if (items.length !== 1) return "Suggested changes";

  const item = items[0];
  if (!item) return "Suggested change";

  if (item.type === "new_subtask") return "New task suggested";
  if (item.type === "update_subtask") return "Task update suggested";
  if (item.type === "deadline_change") return "Deadline update suggested";
  if (item.type === "priority_change") return "Priority update suggested";
  if (item.type === "status_change") return "Status update suggested";
  if (item.type === "budget_change") return "Budget update suggested";

  return "Suggested change";
}

function getReadyHeroSubtitle(
  items: SuggestedProjectUpdateItem[],
  selectedItemIds: Set<string>
) {
  const totalReady = items.length;
  const selectedReady = items.filter((item) => selectedItemIds.has(item.id)).length;

  if (totalReady === 1) {
    return selectedReady === 1
      ? "1 change selected and ready to apply."
      : "1 change found, but it is not selected.";
  }

  if (selectedReady === totalReady) {
    return `${totalReady} changes selected and ready to apply.`;
  }

  return `${selectedReady} of ${totalReady} changes selected.`;
}

function getReadyItemTypeLabel(item: SuggestedProjectUpdateItem) {
  if (item.type === "update_subtask") return "Task update";
  if (item.type === "new_subtask") return "New task";

  return getProjectUpdateItemLabel(item);
}


const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 10,
};

const reviewTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-ink)",
  fontSize: 17,
  lineHeight: 1.2,
  fontWeight: 950,
  letterSpacing: "-0.035em",
};

const reviewTextStyle: CSSProperties = {
  margin: "5px 0 0",
  color: "var(--tt-text-3)",
  fontSize: 12,
  lineHeight: 1.45,
  fontWeight: 700,
};

const reviewBodyStyle: CSSProperties = {
  display: "grid",
  gap: 16,
  minWidth: 0,
};

const emptyStateStyle: CSSProperties = {
  borderRadius: "var(--tt-radius-card)",
  border: "1px solid var(--tt-border)",
  background: "var(--tt-bg)",
  padding: "32px 18px",
  display: "grid",
  justifyItems: "center",
  gap: 8,
  textAlign: "center",
};

const emptyIconStyle: CSSProperties = {
  width: 42,
  height: 42,
  borderRadius: "var(--tt-radius-card)",
  display: "grid",
  placeItems: "center",
  background: "var(--tt-brand-soft)",
  border: "1px solid var(--tt-border)",
  color: "var(--tt-brand-on-soft)",
  fontSize: 18,
  fontWeight: 900,
};

const emptyTitleStyle: CSSProperties = {
  margin: "6px 0 0",
  color: "var(--tt-ink)",
  fontSize: 14,
  lineHeight: 1.25,
  fontWeight: 900,
};

const emptyTextStyle: CSSProperties = {
  margin: 0,
  maxWidth: 340,
  color: "var(--tt-text-3)",
  fontSize: 12,
  lineHeight: 1.45,
  fontWeight: 650,
};

const summaryRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 14,
  padding: "0 0 14px",
  borderBottom: "1px solid var(--tt-border)",
};

const summaryLeftStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 11,
  minWidth: 0,
};

const summaryIconReadyStyle: CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: "var(--tt-radius-card)",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  color: "var(--tt-surface)",
  background: "var(--tt-brand-on-soft)",
  border: "1px solid var(--tt-border)",
  fontSize: 13,
  fontWeight: 950,
};

const summaryIconDoneStyle: CSSProperties = {
  ...summaryIconReadyStyle,
  background: "var(--tt-success-on-soft)",
  border: "1px solid var(--tt-border)",
};

const summaryTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-ink)",
  fontSize: 16,
  lineHeight: 1.15,
  fontWeight: 950,
  letterSpacing: "-0.03em",
};

const summaryTextStyle: CSSProperties = {
  margin: "4px 0 0",
  color: "var(--tt-text-2)",
  fontSize: 12,
  lineHeight: 1.4,
  fontWeight: 700,
};

const summaryMetaPillStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 24,
  padding: "0 9px",
  borderRadius: 999,
  border: "1px solid var(--tt-brand-soft)",
  background: "var(--tt-brand-soft)",
  color: "var(--tt-brand-on-soft)",
  fontSize: 10.5,
  fontWeight: 850,
  whiteSpace: "nowrap",
};

const summaryDonePillStyle: CSSProperties = {
  ...summaryMetaPillStyle,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-success-soft)",
  color: "var(--tt-success-on-soft)",
};

const summaryIconReviewStyle: CSSProperties = {
  ...summaryIconReadyStyle,
  background: "var(--tt-warning-on-soft)",
  border: "1px solid var(--tt-border)",
};

const summaryReviewPillStyle: CSSProperties = {
  ...summaryMetaPillStyle,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-warning-soft)",
  color: "var(--tt-warning-on-soft)",
};

const readySectionStyle: CSSProperties = {
  display: "grid",
  gap: 10,
};

const sectionHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
};

const sectionTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-ink)",
  fontSize: 13.5,
  lineHeight: 1.25,
  fontWeight: 950,
  letterSpacing: "-0.02em",
};

const countPillStyle: CSSProperties = {
  minWidth: 20,
  height: 20,
  padding: "0 6px",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-text-3)",
  fontSize: 10,
  fontWeight: 850,
};

const readyListStyle: CSSProperties = {
  display: "grid",
  gap: 12,
};


const readyItemHeaderStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns:
    "var(--project-update-review-item-header-columns, minmax(0, 1fr) auto)",
  alignItems: "start",
  gap: 14,
};

const readyItemMainStyle: CSSProperties = {
  display: "grid",
  gap: 7,
  minWidth: 0,
};


const selectedControlStyle: CSSProperties = {
  width: "fit-content",
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "5px 9px",
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-brand-soft)",
  color: "var(--tt-brand-on-soft)",
  fontSize: 10.5,
  fontWeight: 850,
  cursor: "pointer",
};

const selectedControlActiveStyle: CSSProperties = {
  border: "1px solid var(--tt-border)",
  background: "var(--tt-brand-soft)",
  color: "var(--tt-brand-on-soft)",
};

const selectedControlInactiveStyle: CSSProperties = {
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-text-3)",
};


const detailsWrapStyle: CSSProperties = {
  marginTop: 2,
};

const detailsSummaryStyle: CSSProperties = {
  width: "fit-content",
  cursor: "pointer",
  color: "var(--tt-brand-on-soft)",
  fontSize: 11.5,
  lineHeight: 1.3,
  fontWeight: 850,
  listStyle: "none",
  padding: "4px 0",
};

const inlineEditStyle: CSSProperties = {
  display: "grid",
  gap: 9,
  marginTop: 8,
  padding: "12px 0 0",
  borderTop: "1px solid var(--tt-border)",
  background: "transparent",
};

const twoColumnStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns:
    "var(--project-update-review-field-columns, repeat(2, minmax(0, 1fr)))",
  gap: 10,
};

const fieldStyle: CSSProperties = {
  display: "grid",
  gap: 5,
  minWidth: 0,
};

const fieldLabelStyle: CSSProperties = {
  color: "var(--tt-text-3)",
  fontSize: 9.5,
  fontWeight: 850,
  textTransform: "uppercase",
  letterSpacing: "0.07em",
};

const inputStyle: CSSProperties = {
  width: "100%",
  minHeight: 36,
  minWidth: 0,
  boxSizing: "border-box",
  border: "1px solid var(--tt-control-border)",
  borderRadius: 10,
  background: "var(--tt-surface)",
  color: "var(--tt-ink)",
  fontSize: 12.5,
  fontWeight: 680,
  padding: "8px 10px",
  outline: "none",
};

const inputDisabledStyle: CSSProperties = {
  ...inputStyle,
  cursor: "not-allowed",
  background: "var(--tt-bg)",
  borderColor: "var(--tt-border)",
  color: "var(--tt-text-3)",
};

const readOnlyValueStyle: CSSProperties = {
  minHeight: 36,
  display: "flex",
  alignItems: "center",
  color: "var(--tt-text-2)",
  fontSize: 12.5,
  fontWeight: 780,
  lineHeight: 1.35,
};

const handledSectionStyle: CSSProperties = {
  display: "grid",
  gap: 12,
  borderRadius: "var(--tt-radius-card)",
  border: "1px solid var(--tt-border)",
  background: "var(--tt-success-soft)",
  padding: 14,
};

const handledSectionCompactStyle: CSSProperties = {
  ...handledSectionStyle,
  marginTop: 0,
};

const handledHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
};

const handledTitleGroupStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  minWidth: 0,
};

const handledIconStyle: CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: "var(--tt-radius-card)",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-success-soft)",
  color: "var(--tt-success-on-soft)",
  fontSize: 13,
  fontWeight: 950,
};

const handledTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-success-on-soft)",
  fontSize: 15,
  lineHeight: 1.2,
  fontWeight: 950,
  letterSpacing: "-0.02em",
};

const handledTextStyle: CSSProperties = {
  margin: "4px 0 0",
  color: "var(--tt-text-2)",
  fontSize: 12,
  lineHeight: 1.4,
  fontWeight: 720,
};

const handledCountStyle: CSSProperties = {
  minWidth: 24,
  height: 24,
  padding: "0 7px",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-success-on-soft)",
  fontSize: 11,
  fontWeight: 900,
};

const findingsListStyle: CSSProperties = {
  display: "grid",
  gap: 6,
};

const findingRowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "22px minmax(0, 1fr)",
  alignItems: "start",
  gap: 8,
  padding: "4px 0",
};

const findingDotStyle: CSSProperties = {
  width: 18,
  height: 18,
  borderRadius: 999,
  display: "grid",
  placeItems: "center",
  fontSize: 10,
  fontWeight: 950,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-success-on-soft)",
};

const findingTitleStyle: CSSProperties = {
  color: "var(--tt-ink)",
  fontSize: 12,
  lineHeight: 1.35,
  fontWeight: 780,
};

const needsReviewSectionStyle: CSSProperties = {
  display: "grid",
  gap: 12,
  borderRadius: "var(--tt-radius-card)",
  border: "1px solid var(--tt-border)",
  background: "var(--tt-warning-soft)",
  padding: 14,
};

const needsReviewHeaderStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
};

const needsReviewTitleGroupStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  minWidth: 0,
};

const needsReviewIconStyle: CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: "var(--tt-radius-card)",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-warning-soft)",
  color: "var(--tt-warning-on-soft)",
  fontSize: 13,
  fontWeight: 950,
};

const needsReviewTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-warning-on-soft)",
  fontSize: 15,
  lineHeight: 1.2,
  fontWeight: 950,
  letterSpacing: "-0.02em",
};

const needsReviewTextStyle: CSSProperties = {
  margin: "4px 0 0",
  color: "var(--tt-text-2)",
  fontSize: 12,
  lineHeight: 1.4,
  fontWeight: 720,
};

const needsReviewCountStyle: CSSProperties = {
  minWidth: 24,
  height: 24,
  padding: "0 7px",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-warning-on-soft)",
  fontSize: 11,
  fontWeight: 900,
};

const needsReviewListStyle: CSSProperties = {
  display: "grid",
  gap: 10,
};

const needsReviewRowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "22px minmax(0, 1fr)",
  alignItems: "start",
  gap: 8,
  padding: "4px 0",
};

const needsReviewDotStyle: CSSProperties = {
  width: 18,
  height: 18,
  borderRadius: 999,
  display: "grid",
  placeItems: "center",
  fontSize: 10,
  fontWeight: 950,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  color: "var(--tt-warning-on-soft)",
};

const needsReviewItemTitleStyle: CSSProperties = {
  color: "var(--tt-ink)",
  fontSize: 12,
  lineHeight: 1.35,
  fontWeight: 780,
};

const needsReviewReasonStyle: CSSProperties = {
  margin: "3px 0 0",
  color: "var(--tt-text-3)",
  fontSize: 11,
  lineHeight: 1.4,
  fontWeight: 650,
};

const completionConflictBoxStyle: CSSProperties = {
  marginTop: 6,
  display: "grid",
  gap: 6,
  padding: "8px 10px",
  borderRadius: "var(--tt-radius-card)",
  border: "1px solid var(--tt-border)",
  background: "var(--tt-warning-soft)",
};

const completionConflictLabelStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-warning-on-soft)",
  fontSize: 11,
  lineHeight: 1.35,
  fontWeight: 850,
};

const completionEvidenceGroupStyle: CSSProperties = {
  display: "grid",
  gap: 2,
};

const completionEvidenceGroupLabelStyle: CSSProperties = {
  color: "var(--tt-warning-on-soft)",
  fontSize: 9.5,
  fontWeight: 850,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
};

const completionEvidenceListStyle: CSSProperties = {
  margin: 0,
  paddingLeft: 16,
  display: "grid",
  gap: 2,
};

const completionEvidenceItemStyle: CSSProperties = {
  color: "var(--tt-text-2)",
  fontSize: 11,
  lineHeight: 1.4,
  fontWeight: 650,
};
