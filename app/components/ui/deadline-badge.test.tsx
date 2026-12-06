// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseDateOnly } from "@/lib/tasks/date-only";
import { DeadlineBadge } from "./deadline-badge";

const today = parseDateOnly("2026-12-02") ?? undefined;

describe("DeadlineBadge", () => {
  it.each([
    ["2026-11-29", "3 days overdue", "overdue"],
    ["2026-12-01", "1 day overdue", "overdue"],
    ["2026-12-02", "Due today", "today"],
    ["2026-12-03", "In 1 day · Thu", "soon"],
    ["2026-12-05", "In 3 days · Sat", "soon"],
    ["2026-12-06", "In 4 days · Sun", "later"],
    ["2026-12-10", "In 8 days · Dec 10", "later"],
  ])("shows %s with its relative label and urgency", (date, label, urgency) => {
    render(<DeadlineBadge deadline={date} today={today} />);
    const badge = screen.getByText(label);
    expect(badge).toHaveAttribute("datetime", date);
    expect(badge).toHaveAttribute("data-urgency", urgency);
  });

  it("uses calendar days across a daylight-saving boundary", () => {
    const saturday = parseDateOnly("2026-03-07") ?? undefined;
    render(<DeadlineBadge deadline="2026-03-09" today={saturday} />);
    expect(screen.getByText("In 2 days · Mon")).toHaveAttribute("data-urgency", "soon");
  });

  it("keeps older free-text deadlines readable and labels an empty deadline", () => {
    render(<><DeadlineBadge deadline="אחרי החג" today={today} /><DeadlineBadge deadline={null} today={today} /></>);
    expect(screen.getByText("אחרי החג")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("אחרי החג")).not.toHaveAttribute("datetime");
    expect(screen.getByText("No deadline")).toBeVisible();
  });
});
