// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showToast } from "@/app/components/ui/toast";
import { dateOnlyToLocalDate, localDateToDateOnly, todayDateOnly } from "@/lib/tasks/date-only";
import { TodayWorkspace } from "./today-workspace";

vi.mock("@/app/components/ui/toast", () => ({ showToast: vi.fn() }));

function dayFromToday(offset: number) {
  const date = dateOnlyToLocalDate(todayDateOnly());
  date.setDate(date.getDate() + offset);
  return localDateToDateOnly(date);
}

const project = {
  id: "project-a", title: "Site refresh", client_id: "client-a", client_name: "סטודיו גפן",
  status: "In Progress", is_archived: false, amount: "₪4,800", amount_value: null, currency_code: null,
  deadline_date: dayFromToday(30), deadline_text: null, created_at: new Date().toISOString(),
};
const task = {
  id: 11, client: null, project_id: project.id, task: "Send mockups", deadline: dayFromToday(-2),
  deadline_date: dayFromToday(-2), amount: "", status: "New", source: "manual", priority: "Medium",
};

function setup(markTaskDone = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)) {
  const onSearch = vi.fn();
  const onShareProject = vi.fn();
  render(<TodayWorkspace email="owner@example.test" tasks={[task]} tasksLoading={false} tasksError=""
    clientShareEnabled onSearch={onSearch} onMarkTaskDone={markTaskDone} onMarkProjectDone={vi.fn()}
    onShareProject={onShareProject} />);
  return { onSearch, onShareProject, markTaskDone };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    projects: [project], messages: { count: 0, items: [] }, activity: [{
      id: "event-a", project_id: project.id, event_type: "status_updated", next_status: "Done",
      event_title: "Status updated", event_summary: null, created_at: new Date(Date.now() - 7_200_000).toISOString(),
    }],
  })));
});
afterEach(() => vi.unstubAllGlobals());

describe("Today workspace interactions", () => {
  it("names the driving task, updates immediately, and rolls back after a failed save", async () => {
    const save = Promise.withResolvers<void>();
    const { markTaskDone } = setup(vi.fn(() => save.promise));
    expect(await screen.findByText("Task overdue")).toBeVisible();
    expect(screen.queryByText("2 days overdue")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark task done: Send mockups" }));
    expect(screen.queryByText("Task overdue")).toBeNull();
    expect(markTaskDone).toHaveBeenCalledWith(11);
    await act(async () => save.reject(new Error("Saving failed")));
    expect(await screen.findByText("Task overdue")).toBeVisible();
    expect(showToast).toHaveBeenCalledWith("Could not mark the task done", "error");
  });

  it("filters attention and opens the selected project sharing flow from the empty state", async () => {
    const { onShareProject } = setup();
    const filter = await screen.findByRole("button", { name: /Waiting on client/ });
    fireEvent.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("No projects match this filter")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Share a client link" }));
    const dialog = screen.getByRole("dialog", { name: "Share a client link" });
    expect(within(dialog).getByRole("combobox", { name: "Project" })).toHaveValue(project.id);
    fireEvent.click(within(dialog).getByRole("button", { name: "Open sharing" }));
    expect(onShareProject).toHaveBeenCalledWith(project.id);
  });

  it("uses the project name and a relative activity time with a full-date tooltip", async () => {
    setup();
    const time = await screen.findByText("2h ago");
    expect(time).toHaveAttribute("title", expect.stringMatching(/\d{4}/));
    expect(time.closest("li")?.querySelector("[data-tone]")).toHaveAttribute("data-tone", "done");
    expect(screen.getByRole("link", { name: "Site refresh" })).toHaveAttribute("href", "/dashboard?view=tasks&projectId=project-a");
  });
});
