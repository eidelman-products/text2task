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
    expect(summary.totals).toEqual(["$1,435", "₪4,800"]);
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

  it("includes an active Hebrew legacy project in the count, ILS line, and month subtotal", () => {
    const legacy = {
      ...task(10, "", "2026-12-31", "New"), project_id: null,
      client: { id: "gefen", name: "סטודיו גפן" }, amount: "4,800 ש״ח",
      raw_input: "Studio Gefen request",
    };
    const summary = buildTodaySummary([
      project("one", { amount_value: 1000, currency_code: " USD ", deadline_date: "2026-12-16" }),
      project("two", { amount: "$285", deadline_date: "2026-12-30" }),
    ], [legacy, { ...legacy, id: 11 }, task(12, "one", "2026-12-16", "In Progress")], today);

    expect(summary.activeCount).toBe(3);
    expect(summary.totals).toEqual(["$1,285", "₪4,800"]);
    expect(summary.dueThisMonth).toEqual(["$1,285", "₪4,800"]);
  });

  it("includes the staging ILS budget only while its project is active", () => {
    const shekels = project("shekels", {
      amount: "4800 ILS", amount_value: 4800, currency_code: "ILS",
      deadline_date: "2026-12-31", deadline_text: "2026-12-31", status: "Done",
    });
    const dollars = [
      project("one", { amount: "500 USD", amount_value: 500, currency_code: "USD", deadline_date: "2026-12-10" }),
      project("two", { amount: "785 USD", amount_value: 785, currency_code: "USD", deadline_date: "2026-12-11" }),
      project("three", { amount: "150 USD", amount_value: 150, currency_code: "USD", status: "Done" }),
    ];
    const tasks = [31, 32].map((id) => ({
      ...task(id, shekels.id, "", "Done"), deadline_date: null,
      amount: "4800 ILS", amount_value: 4800, currency_code: "ILS",
    }));
    expect(buildTodaySummary([...dollars, shekels], tasks, today)).toMatchObject({
      activeCount: 2, totals: ["$1,285"], dueThisMonth: ["$1,285"],
    });
    expect(buildTodaySummary([...dollars, { ...shekels, status: "In Progress" }], tasks, today)).toMatchObject({
      activeCount: 3, totals: ["$1,285", "₪4,800"], dueThisMonth: ["$1,285", "₪4,800"],
    });
  });

  it("uses the project's task budget fallback for Pipeline and attention counters", () => {
    const shekels = project("shekels", { deadline_date: "2026-12-31" });
    const tasks = [41, 42].map((id) => ({
      ...task(id, shekels.id, "2026-12-05", "New"), amount_value: 4800, currency_code: "ILS",
    }));
    expect(buildTodaySummary([shekels], tasks, today)).toMatchObject({
      activeCount: 1, totals: ["₪4,800"], dueThisMonth: ["₪4,800"], atRisk: ["₪4,800"],
    });
  });

  it("uses whichever deadline drives attention and keeps project and task totals distinct", () => {
    const summary = buildTodaySummary([
      project("first", { amount_value: 500, currency_code: "USD", deadline_date: "2026-12-31" }),
      project("second", { amount_value: 4800, currency_code: " nis ", deadline_date: "2026-12-03" }),
    ], [task(21, "first", "2026-12-04", "New"), task(22, "second", "2026-12-11", "New")], today);
    expect(summary.attention.find(({ project: parent }) => parent.id === "first")).toMatchObject({
      deadline: "2026-12-04", task: { id: 21 },
    });
    expect(summary.attention.find(({ project: parent }) => parent.id === "second")?.task).toBeNull();
    expect(summary.counts.overdue).toBe(2);
    expect(summary.taskCounts.overdue).toBe(1);
    expect(summary.atRisk).toEqual(["$500", "₪4,800"]);
    expect(summary.overdueAmounts).toEqual(["₪4,800"]);
  });
});
