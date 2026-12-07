import { describe, expect, it } from "vitest";
import { getDashboardAlerts } from "./get-dashboard-alerts";

describe("Today attention", () => {
  it("ignores a completed project and its tasks, and completed tasks on open projects", () => {
    const due = "2025-08-27";
    const finished = { id: "finished", status: "Completed", deadline_date: due };
    const open = { id: "open", status: "In Progress", deadline_date: due };
    const result = getDashboardAlerts([
      { id: 1, task: "Open task on completed project", status: "New", deadline_date: due, project: finished },
      { id: 2, task: "Completed task on open project", status: "Done", deadline_date: due, project: open },
    ]);
    expect(result.overdue.map(({ id, usesProjectDeadline }) => [id, usesProjectDeadline])).toEqual([[2, true]]);
    expect(result.counts.totalAttention).toBe(1);
  });
});
