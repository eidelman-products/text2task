import type { CSSProperties } from "react";

const ACCENT_COLOR = "var(--tt-brand-on-soft)";

export const historyContentStyle: CSSProperties = {
  display: "grid",
  gap: 16,
  fontSize: 14,
  overflowWrap: "anywhere",
};

export const summaryStripStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 0,
  padding: "7px 0 0",
  borderRadius: 0,
  border: "none",
  background: "transparent",
  boxShadow: "none",
};

export const summaryMetricStyle: CSSProperties = {
  minWidth: 0,
  display: "inline-flex",
  alignItems: "baseline",
  gap: 4,
  padding: 0,
  borderRadius: 0,
  border: "none",
  background: "transparent",
};

export const summaryMetricValueStyle: CSSProperties = {
  color: "var(--tt-text-2)",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1.4,
};

export const summaryMetricLabelStyle: CSSProperties = {
  color: "var(--tt-text-3)",
  fontSize: 12,
  fontWeight: 600,
  textTransform: "none",
  letterSpacing: "0",
};

export const projectContextStripStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  padding: "4px 2px 13px",
  borderRadius: 0,
  border: "none",
  borderBottom: "1px solid var(--tt-border)",
  background: "transparent",
};

export const projectContextStatStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 0,
  minWidth: 0,
  padding: 0,
  borderRadius: 0,
  border: "none",
  background: "transparent",
};

export const projectSummaryTitleStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  flexWrap: "wrap",
  gap: 0,
  color: "var(--tt-ink)",
  fontSize: 16,
  fontWeight: 600,
  lineHeight: 1.35,
};

export const projectSummaryClientStyle: CSSProperties = {
  color: "var(--tt-text-2)",
  fontWeight: 600,
};

export const projectSummaryMetaStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 0,
  color: "var(--tt-text-3)",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1.5,
};

export const summarySeparatorStyle: CSSProperties = {
  display: "inline-block",
  padding: "0 7px",
  color: "var(--tt-neutral-status)",
  fontWeight: 700,
};

export const historyToolbarStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 10,
  padding: "2px 2px 0",
};

export const historyCountStyle: CSSProperties = {
  color: "var(--tt-text-3)",
  fontSize: 12,
  fontWeight: 600,
};

export const historyListStyle: CSSProperties = {
  display: "grid",
  gap: 0,
  paddingTop: 2,
};

export const timelineEntryStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "22px minmax(0, 1fr)",
  gap: 8,
  alignItems: "stretch",
};

export const timelineRailStyle: CSSProperties = {
  display: "grid",
  gridTemplateRows: "16px 1fr",
  justifyItems: "center",
  paddingTop: 16,
};

export const timelineDotStyle: CSSProperties = {
  width: 9,
  height: 9,
  borderRadius: 999,
  border: "2px solid var(--tt-surface)",
};

export const timelineLineStyle: CSSProperties = {
  width: 1,
  minHeight: 18,
  background: "var(--tt-border)",
};

export const updateCardStyle: CSSProperties = {
  display: "grid",
  gap: 9,
  padding: "12px 12px 13px",
  marginBottom: 6,
  borderRadius: 10,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-surface)",
  boxShadow: "none",
};

export const updateCardHeaderStyle: CSSProperties = {
  flexWrap: "wrap",
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 10,
};

export const updateMetaStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 5,
  alignItems: "center",
};

export const sourceBadgeStyle: CSSProperties = {
  padding: "4px 7px",
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-brand-soft)",
  color: ACCENT_COLOR,
  fontSize: 12,
  fontWeight: 600,
};

export const statusBadgeStyle: CSSProperties = {
  padding: "4px 7px",
  borderRadius: 999,
  border: "1px solid var(--tt-border)",
  background: "var(--tt-bg)",
  color: "var(--tt-text-2)",
  fontSize: 12,
  fontWeight: 600,
};

export const updateDateStyle: CSSProperties = {
  color: "var(--tt-text-3)",
  fontSize: 12,
  fontWeight: 700,
  whiteSpace: "nowrap",
};

export const rawInputStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-text-2)",
  fontSize: 13,
  lineHeight: 1.55,
  fontWeight: 600,
  padding: "6px 10px",
  borderRadius: 0,
  borderInlineStart: "2px solid var(--tt-border)",
  background: "transparent",
  fontStyle: "italic",
};

export const summaryRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
};

export const summaryPillStyle: CSSProperties = {
  padding: 0,
  borderRadius: 0,
  background: "transparent",
  border: "none",
  color: "var(--tt-text-2)",
  fontSize: 12,
  fontWeight: 600,
};

export const itemListStyle: CSSProperties = {
  display: "grid",
  gap: 0,
  paddingTop: 3,
  borderTop: "1px solid var(--tt-border)",
};

export const itemCardStyle: CSSProperties = {
  display: "grid",
  gap: 6,
  padding: "9px 2px",
  borderRadius: 0,
  border: "none",
  borderBottom: "1px solid var(--tt-border)",
  background: "transparent",
};

export const itemHeaderStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: 8,
};

export const itemBadgesStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 5,
};

export const itemTypeBadgeStyle: CSSProperties = {
  padding: "3px 7px",
  borderRadius: 999,
  background: "var(--tt-brand-soft)",
  border: "1px solid var(--tt-border)",
  color: ACCENT_COLOR,
  fontSize: 12,
  fontWeight: 600,
};

export const itemStatusBadgeStyle: CSSProperties = {
  padding: "3px 7px",
  borderRadius: 999,
  background: "var(--tt-bg)",
  border: "1px solid var(--tt-border)",
  color: "var(--tt-text-2)",
  fontSize: 12,
  fontWeight: 600,
};

export const itemTitleStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-ink)",
  fontSize: 13,
  fontWeight: 600,
  lineHeight: 1.3,
};

export const itemDescriptionStyle: CSSProperties = {
  margin: 0,
  color: "var(--tt-text-3)",
  fontSize: 12,
  lineHeight: 1.4,
  fontWeight: 600,
};

export const valueRowsStyle: CSSProperties = {
  display: "grid",
  gap: 0,
  padding: "2px 0 0",
  borderRadius: 0,
  border: "none",
  background: "transparent",
};

export const valueRowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "110px minmax(0, 1fr)",
  gap: 10,
  padding: "4px 0",
  borderBottom: "1px solid var(--tt-border)",
};

export const valueLabelStyle: CSSProperties = {
  color: "var(--tt-text-3)",
  fontSize: 12,
  fontWeight: 600,
};

export const valueTextStyle: CSSProperties = {
  color: "var(--tt-ink)",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1.35,
};
