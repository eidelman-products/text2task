import { describe, expect, it } from "vitest";
import type { TodayProject } from "@/lib/dashboard/today-data";
import { parseDateOnly } from "@/lib/tasks/date-only";
import type { TaskRow } from "../tasks/task-types";
import { buildTodaySummary } from "./today-model";

function project(id: string, overrides: Partial<TodayProject> = {}): TodayProject {
  return {
    id, title: id, status: "New", client_name: "", client_id: null, is_archived: false,
    amount: null, amount_value: null, currency_code: null, deadline_date: null,
    deadline_text: null, created_at: "2026-12-01T00:00:00Z", ...overrides,
  };
}

const today = parseDateOnly("2026-12-07");
if (!today) throw new Error("Invalid fixture date");

function task(id: number, parent: string, day: string, status: string): TaskRow {
  return {
    id, client: null, project_id: parent, task: "Task", deadline: day, deadline_date: day, status,
    amount: "", priority: "Medium", source: "manual",
  };
}

describe("Today project summary", () => {
  it("adds stored active project budgets once per currency and omits archived and completed budgets", () => {
    const summary = buildTodaySummary([
      project("one", { amount_value: 4800, currency_code: "ILS", deadline_date: "2026-12-01" }),
      project("two", { amount_value: 1200, currency_code: "USD", deadline_date: "2026-12-10" }),
      project("three", { amount: "$235" }),
      project("no currency", { amount_value: 999 }),
      project("done", { amount_value: 600, currency_code: "USD", status: "Completed" }),
      project("archived", { amount_value: 600, currency_code: "ILS", is_archived: true }),
    ], [task(1, "one", "2026-12-05", "New"), task(2, "one", "2026-12-06", "New")], today);
    expect(summary.totals).toEqual(["₪4,800", "$1,435"]);
    expect(summary.overdueAmounts).toEqual(["₪4,800"]);
    expect(summary.dueThisMonth).toEqual(["$1,200"]);
    expect(summary.activeCount).toBe(4);
  });

  it("counts each project once, ignores Done tasks, and includes waiting without a date", () => {
    const summary = buildTodaySummary([
      project("overdue"),
      project("upcoming"),
      project("waiting", { status: "Waiting on client" }),
      project("completed", { status: "Done", deadline_date: "2026-01-01" }),
    ], [
      task(1, "overdue", "2026-12-01", "In Progress"),
      task(2, "overdue", "2026-12-02", "New"),
      task(3, "upcoming", "2026-11-01", "Done"),
      task(4, "upcoming", "2026-12-14T23:30:00-08:00", "New"),
      task(5, "completed", "2026-01-01", "New"),
    ], today);
    expect(summary.counts).toEqual({ overdue: 1, upcoming: 1, waiting: 1 });
    expect(summary.attention.map(({ project: { id } }) => id)).toEqual(["overdue", "upcoming", "waiting"]);
    expect(summary.attention[1]).toMatchObject({ deadline: "2026-12-14", done: 1, total: 2, task: { id: 4 } });
  });
});
