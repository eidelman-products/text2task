// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseDateOnly } from "@/lib/tasks/date-only";
import { showToast } from "@/app/components/ui/toast";
import { buildTaskProjectGroups } from "../tasks/task-utils";
import type { ProjectEntity, TaskRow } from "../tasks/task-types";
import ProjectsWorkspace from "./projects-workspace";
import { filterAndSortProjects, formatProjectBudget, formatProjectBudgetTotals, groupProjectsByDeadline } from "./projects-model";
import { useProjectStatusMove } from "./use-project-status-move";

vi.mock("@/app/components/ui/toast", () => ({ showToast: vi.fn() }));

const projectId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";

function task(id: number, project: ProjectEntity, fields: Partial<TaskRow> = {}): TaskRow {
  return {
    id, project, project_id: project.id, client: null, task: "Replace hero photo",
    amount: "", deadline: "", priority: "Medium", status: "New", source: "manual", ...fields,
  };
}

function project(fields: Partial<ProjectEntity> = {}) {
  return buildTaskProjectGroups([task(1, {
    id: projectId, title: "אתר חדש", client_name: "סטודיו", status: "In Progress", ...fields,
  })])[0];
}

const filters = {
  search: "", status: "all", priority: "all", client: "", sort: "deadline-asc",
} as const;

function workspaceProps(overrides: Partial<ComponentProps<typeof ProjectsWorkspace>> = {}): ComponentProps<typeof ProjectsWorkspace> {
  const visible = [project()];
  return {
    userId: "fixture-owner", canExport: false, archived: false, archivedCount: 0,
    allProjects: visible, projects: visible, search: "", status: "all", priority: "all",
    client: "", sort: "deadline-asc", onRefresh: vi.fn(), busy: false,
    savingTaskIds: {},
    onScope: vi.fn(), onSearch: vi.fn(), onStatus: vi.fn(), onPriority: vi.fn(),
    onClient: vi.fn(), onSort: vi.fn(), onExport: vi.fn(), onOpen: vi.fn(), onArchive: vi.fn(), onRestore: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("project presentation", () => {
  it("keeps completed projects in the last group regardless of their deadline", () => {
    const today = parseDateOnly("2026-12-07");
    if (!today) throw new Error("Fixture date is invalid");
    const completed = project({ status: "Complete", deadline_date: "2026-08-27" });
    const overdue = project({ status: "In Progress", deadline_date: "2026-08-27" });
    expect(groupProjectsByDeadline([completed, overdue], today).map(({ id, projects }) => [id, projects]))
      .toEqual([["overdue", [overdue]], ["completed", [completed]]]);
  });

  it("groups rolling seven-day deadlines across a daylight-saving transition", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const today = parseDateOnly("2026-03-06");
    if (!today) throw new Error("Fixture date is invalid");

    const groups = groupProjectsByDeadline([
      project({ title: "Late", deadline_date: "2026-03-05" }),
      project({ title: "Today", deadline_date: "2026-03-06" }),
      project({ title: "Seven days", deadline_date: "2026-03-13" }),
      project({ title: "Eight days", deadline_date: "2026-03-14" }),
      project({ title: "Free text", deadline_text: "After the holiday", deadline_date: null }),
    ], today);
    expect(groups.map(({ label, projects }) => [label, projects.map(({ projectTitle }) => projectTitle)])).toEqual([
      ["Overdue", ["Late"]],
      ["This week", ["Today", "Seven days"]],
      ["Later", ["Eight days"]],
      ["No deadline", ["Free text"]],
    ]);
    expect(groupProjectsByDeadline([project()], today).map(({ label }) => label)).toEqual(["No deadline"]);
  });

  it.each([
    ["ILS", 4800, "₪4,800"], ["USD", 150, "$150"], ["EUR", 29.5, "€29.5"],
  ] as const)("uses the stored %s currency", (currency, value, expected) => {
    expect(formatProjectBudget(project({ amount_value: value, currency_code: currency }))).toBe(expected);
  });

  it("preserves a currencyless amount and declines to total mixed legacy currencies", () => {
    expect(formatProjectBudget(project({ amount_value: 4800 }))).toBe("4,800");
    const owner = { id: projectId };
    expect(formatProjectBudget(buildTaskProjectGroups([
      task(1, owner, { amount: "100 USD" }),
      task(2, owner, { amount: "100 ILS" }),
    ])[0])).toBe("Mixed currencies");
  });

  it("totals budgets independently by stored currency and skips amounts without a known currency", () => {
    expect(formatProjectBudgetTotals([
      project({ amount_value: 150, currency_code: "USD" }),
      project({ amount_value: 20, currency_code: "usd" }),
      project({ amount_value: 4800, currency_code: "ILS" }),
      project({ amount_value: 90 }),
    ])).toEqual(["₪4,800", "$170"]);
  });

  it("matches project status, priority, client identity and subtask search without discarding siblings", () => {
    const entity = {
      id: projectId, client_id: "client-a", client_name: "Same name", title: "New site",
      priority: "High", status: "Waiting on client",
    };
    const groups = buildTaskProjectGroups([
      task(1, entity),
      task(2, entity, { task: "Write the footer copy" }),
      task(3, { ...entity, id: secondId, client_id: "client-b" }),
    ]);
    const result = filterAndSortProjects(groups, {
      ...filters, search: "HERO PHOTO", client: "id:client-a", status: "waiting-on-client", priority: "high",
    });
    expect(result).toHaveLength(1);
    expect(result[0].taskIds).toEqual([1, 2]);
    expect(filterAndSortProjects(groups, { ...filters, priority: "low" })).toEqual([]);
  });

  it("breaks sort ties by stable identity and leaves undated work last in reverse deadline order", () => {
    const a = project({ id: projectId, deadline_date: "2026-12-08" });
    const b = project({ id: secondId, deadline_date: "2026-12-08" });
    const later = project({ id: "33333333-3333-4333-8333-333333333333", deadline_date: "2026-12-10" });
    const undated = project({ id: "44444444-4444-4444-8444-444444444444" });
    expect(filterAndSortProjects([undated, b, a, later], { ...filters, sort: "deadline-desc" }))
      .toEqual([later, a, b, undated]);
  });
});

describe("Projects workspace", () => {
  it("selects projects independently of task IDs and confirms exactly the visible projects", async () => {
    const user = userEvent.setup();
    const empty = { ...project({ title: "Empty" }), taskIds: [], tasks: [], subtasks: [] };
    const projects = [empty, project({ id: secondId, title: "Full" })];
    const request = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    const props = workspaceProps({ projects, allProjects: projects });
    render(<ProjectsWorkspace {...props} />);
    const row = screen.getByRole("checkbox", { name: "Select Empty" });
    const header = screen.getByRole("checkbox", { name: "Select all visible projects" });
    row.focus();
    await user.keyboard(" ");
    expect(row).toBeChecked();
    expect(row).toHaveFocus();
    expect(header).toBePartiallyChecked();
    expect(screen.getByText("1 project selected")).toBeVisible();
    await user.click(header);
    expect(header).toBeChecked();
    expect(screen.getByText("2 projects selected")).toBeVisible();
    await user.click(header);
    expect(screen.queryByText("2 projects selected")).toBeNull();
    await user.click(header);
    const remove = screen.getByRole("button", { name: "Delete selected" });
    await user.click(remove);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(remove).toHaveFocus();
    expect(request).not.toHaveBeenCalled();
    await user.click(remove);
    await user.click(screen.getByRole("button", { name: "Delete projects" }));
    expect(request).toHaveBeenCalledWith("/api/projects/bulk-action", expect.objectContaining({
      body: JSON.stringify({ action: "soft_delete", targets: [
        { kind: "project", projectId }, { kind: "project", projectId: secondId },
      ] }),
    }));
    expect(props.onOpen).not.toHaveBeenCalled();
    expect(props.onRefresh).toHaveBeenCalledOnce();
    expect(header).not.toBeChecked();
  });

  it("keeps Board selection local to the tab and handles archive and restore", async () => {
    const user = userEvent.setup();
    const request = vi.fn().mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    const projects = [project({ status: "Done", title: "Finished" })];
    const props = workspaceProps({ projects, allProjects: projects });
    const { rerender } = render(<ProjectsWorkspace {...props} />);
    await user.click(screen.getByRole("checkbox", { name: "Select Finished" }));
    await user.click(screen.getByRole("button", { name: "Board" }));
    const all = () => screen.getByRole("checkbox", { name: "Select all visible projects" });
    expect(all()).toBeChecked();
    rerender(<ProjectsWorkspace {...props} status="done" />);
    expect(all()).not.toBeChecked();
    await user.click(all());
    await user.click(screen.getByRole("button", { name: "Archive selected" }));
    expect(request).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Archive projects" }));
    rerender(<ProjectsWorkspace {...props} archived />);
    expect(all()).not.toBeChecked();
    await user.click(all());
    expect(screen.queryByText("Mark done")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Restore selected" }));
    expect(request.mock.calls.map(([, init]) => JSON.parse(init.body).action)).toEqual(["archive", "restore"]);
  });

  it("changes project status through the board route, even without live tasks", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ project: { id: projectId, status: "Done" } }));
    vi.stubGlobal("fetch", request);
    const empty = { ...project(), taskIds: [], tasks: [], subtasks: [] };
    render(<ProjectsWorkspace {...workspaceProps({ projects: [empty] })} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all visible projects" }));
    await userEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(request).toHaveBeenCalledWith("/api/projects/update", expect.objectContaining({
      body: JSON.stringify({ projectId, field: "status", value: "Done" }),
    }));
    expect(screen.queryByText("1 project selected")).toBeNull();
  });

  it("shows a neutral past deadline in both views for completed projects", async () => {
    const complete = project({ status: "Done", deadline_date: "2026-08-27" });
    render(<ProjectsWorkspace {...workspaceProps({ projects: [complete], allProjects: [complete] })} />);
    const group = screen.getByRole("region", { name: "Completed" });
    expect(within(group).getByText("Aug 27").closest(".tt-deadline")).toHaveTextContent("Completed · Aug 27");
    expect(screen.queryByRole("region", { name: "Overdue" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    const lane = screen.getByRole("region", { name: "Done" });
    expect(within(lane).getByText("Aug 27").closest(".tt-project-board-card")).not.toHaveAttribute("data-overdue");
  });

  it("pairs each directional client name with its stable avatar in List and Board", async () => {
    const client = { client_id: "client-gefen", client_name: "סטודיו גפן" };
    const projects = [
      project({ ...client, id: projectId, title: "First project" }),
      project({ ...client, id: secondId, title: "Second project", status: "Waiting on client" }),
    ];
    render(<ProjectsWorkspace {...workspaceProps({ projects, allProjects: projects })} />);

    const list = screen.getAllByText("סג");
    expect(list).toHaveLength(2);
    const tone = list[0].parentElement?.getAttribute("data-tone");
    expect(tone).toBeTruthy();
    expect(list[1].parentElement).toHaveAttribute("data-tone", tone);
    expect(within(screen.getAllByRole("listitem")[0]).getByText("סטודיו גפן")).toHaveAttribute("dir", "auto");

    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    const board = screen.getByRole("region", { name: "Projects board" });
    expect(within(board).getAllByText("סג")).toHaveLength(2);
    for (const initials of within(board).getAllByText("סג")) {
      expect(initials.parentElement).toHaveAttribute("data-tone", tone);
    }
    expect(within(board).getAllByText("סטודיו גפן")[0]).toHaveAttribute("dir", "auto");
  });

  it("renders a read-only list row with bidirectional text and opens details", async () => {
    const props = workspaceProps();
    render(<ProjectsWorkspace {...props} />);
    const open = screen.getByRole("button", { name: "Open אתר חדש" });
    expect(within(open).getByText("אתר חדש")).toHaveAttribute("dir", "auto");
    expect(within(screen.getByRole("listitem")).getByText("סטודיו")).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("progressbar", { name: "0 of 1 tasks completed" })).toBeVisible();
    const row = open.closest("li");
    expect(row?.querySelector("select, input:not([type=checkbox])")).toBeNull();
    await userEvent.click(open);
    expect(props.onOpen).toHaveBeenCalledWith(props.projects[0]);
  });

  it("offers CSV only to Pro and keeps the existing export action", async () => {
    const props = workspaceProps();
    const { rerender } = render(<ProjectsWorkspace {...props} />);
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
    rerender(<ProjectsWorkspace {...props} canExport />);
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(props.onExport).toHaveBeenCalledOnce();
  });

  it("remembers the selected view per user, even if writes are blocked for another user", async () => {
    const first = render(<ProjectsWorkspace {...workspaceProps()} />);
    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    first.unmount();
    const reopening = render(<ProjectsWorkspace {...workspaceProps()} />);
    expect(screen.getByRole("button", { name: "Board" })).toHaveAttribute("aria-pressed", "true");
    reopening.unmount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
    render(<ProjectsWorkspace {...workspaceProps({ userId: "other-owner" })} />);
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Board" }));
    expect(screen.getByRole("region", { name: "Projects board" })).toBeVisible();
  });

  function BoardFixture() {
    const [saved, setSaved] = useState([project()]);
    const { pending, move } = useProjectStatusMove((id, fields) => {
      setSaved((current) => current.map((item) => item.project_id === id ? { ...item, status: fields.status } : item));
    });
    const visible = saved.map((item) => ({ ...item, status: pending[projectId] ?? item.status }));
    return <ProjectsWorkspace {...workspaceProps({
      allProjects: visible, projects: visible,
      onMove: (item, status) => { if (item.project_id) void move(item.project_id, status); },
    })} />;
  }

  it("moves a card using the keyboard action and saves through the existing project update route", async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      project: { id: projectId, status: "Waiting on client" },
    })));
    vi.stubGlobal("fetch", request);
    localStorage.setItem("text2task:projects-view:fixture-owner", "board");
    render(<BoardFixture />);
    const trigger = screen.getByRole("button", { name: "More actions for אתר חדש" });
    trigger.focus();
    const user = userEvent.setup();
    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Project actions" });
    within(dialog).getByRole("button", { name: "Waiting on client" }).focus();
    await user.keyboard("{Enter}");
    expect(await within(screen.getByRole("region", { name: "Waiting on client" }))
      .findByRole("button", { name: "Open אתר חדש" })).toBeVisible();
    expect(request).toHaveBeenCalledWith("/api/projects/update", expect.objectContaining({
      method: "POST", body: JSON.stringify({ projectId, field: "status", value: "Waiting on client" }),
    }));
    expect(showToast).toHaveBeenCalledWith("Project status updated", "success");
  });

  it("moves immediately on drop and restores the original column when the server rejects it", async () => {
    let rejectUpdate: (value: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise<Response>((resolve) => {
      rejectUpdate = resolve;
    })));
    localStorage.setItem("text2task:projects-view:fixture-owner", "board");
    render(<BoardFixture />);
    const card = screen.getByRole("button", { name: "Open אתר חדש" }).closest("[draggable=true]");
    if (!card) throw new Error("The project card is not draggable");
    const value = new Map<string, string>();
    const dataTransfer = {
      types: ["application/x-text2task-project"],
      setData: (key: string, data: string) => value.set(key, data),
      getData: (key: string) => value.get(key) ?? "",
    };
    fireEvent.dragStart(card, { dataTransfer });
    const done = screen.getByRole("region", { name: "Done" });
    fireEvent.dragOver(done, { dataTransfer });
    fireEvent.drop(done, { dataTransfer });
    expect(within(done).getByRole("button", { name: "Open אתר חדש" })).toBeVisible();

    await act(async () => { rejectUpdate(new Response("{}", { status: 500 })); });
    expect(within(screen.getByRole("region", { name: "In progress" }))
      .getByRole("button", { name: "Open אתר חדש" })).toBeVisible();
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("previous status was restored"), "error");
  });
});
