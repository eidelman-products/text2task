// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { buildTaskProjectGroups } from "../tasks/task-utils";
import type { TaskRow } from "../tasks/task-types";
import ProjectUpdateHistoryModal from "../tasks/project-updates/project-update-history-modal";
import { describeBulkTargets } from "../tasks/use-task-bulk-actions";
import { ProjectDetailEditor } from "./project-detail-editor";
import { ProjectDetail } from "./project-detail";
import { buildWorkspaceProjectGroups } from "./projects-model";

vi.mock("@/lib/activity/use-track-product-view.client", () => ({ useTrackProductView: vi.fn() }));
vi.mock("@/app/components/ui/toast", () => ({ showToast: vi.fn(), dismissToast: vi.fn() }));

const id = "11111111-1111-4111-8111-111111111111";
const client = { id: "22222222-2222-4222-8222-222222222222", name: "סטודיו גפן" };
const entity = { id, client_id: client.id, client_name: client.name, title: "עיצוב אתר",
  amount: "4800 ILS", amount_value: 4800, currency_code: "ILS", status: "In Progress", deadline_date: "2026-12-17" };

const initialTasks: TaskRow[] = [
  { id: 12, project: entity, project_id: id, client, task: "Check the footer", amount: "", deadline: "Aug 27",
    deadline_date: "2026-08-27T00:00:00+00:00", status: "Done", priority: "Medium", source: "manual" },
  { id: 13, project: entity, project_id: id, client, task: "Draft copy", amount: "", deadline: "",
    status: "New", priority: "Medium", source: "manual" },
];

function setup(overrides: Partial<ComponentProps<typeof ProjectDetail>> = {}) {
  const props = {
    project: buildTaskProjectGroups(initialTasks)[0], projectId: id, archived: false, busy: false,
    shareOpen: false, activityRevision: 0, flashTaskId: null, selectedTaskIds: [],
    onBack: vi.fn(), onTaskNode: vi.fn(), onSelectTask: vi.fn(), onSelectAll: vi.fn(),
    onSaveProject: vi.fn().mockResolvedValue(undefined), onSaveTask: vi.fn().mockResolvedValue(undefined),
    onAddTask: vi.fn().mockResolvedValue(undefined), onArchive: vi.fn(), onRestore: vi.fn(),
    onDeleteProject: vi.fn(), onDeleteTask: vi.fn(), onArchiveTask: vi.fn(),
    onRestoreTask: vi.fn(), onCopyTask: vi.fn(), onCopyProject: vi.fn(),
    ...overrides,
  } satisfies ComponentProps<typeof ProjectDetail>;
  return props;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, events: [], updates: [] })));
});
afterEach(() => vi.unstubAllGlobals());

describe("the project page", () => {
  it("replaces the empty client-link summary with the modal's confirmed link before closing", async () => {
    const fetchMock = vi.fn(async (url: string) => Response.json(
      url.startsWith("/api/share-links/summary?")
        ? { ok: true, data: { [id]: {
          projectId: id, linkId: null, state: null, expiresAt: null, hasPin: false, createdAt: null,
          lastViewedAt: null, viewCount: 0, taskCount: 0, resourceCount: 0, unreadCount: null,
        } } }
        : { ok: true, events: [], updates: [] }
    ));
    vi.stubGlobal("fetch", fetchMock);
    const props = setup({ onOpenShare: vi.fn() });
    const { rerender } = render(<ProjectDetail {...props} />);
    expect(await screen.findByText("No link created")).toBeVisible();

    const managedShareLink = { id: client.id, state: "active" as const };
    rerender(<ProjectDetail {...props} shareOpen managedShareLink={managedShareLink} />);
    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.getByRole("button", { name: "Manage client link" })).toBeVisible();
    rerender(<ProjectDetail {...props} managedShareLink={managedShareLink} />);
    expect(screen.getByText("Active")).toBeVisible();
    expect(fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/share-links/summary?"))).toHaveLength(1);
  });

  it("rewrites project values only after a successful explicit save", async () => {
    const props = setup();
    function Fixture() {
      const [project, setProject] = useState(props.project);
      return <ProjectDetail {...props} project={project} onSaveProject={async (_, value) => {
        await props.onSaveProject("title", value);
        setProject((current) => ({ ...current, projectTitle: value }));
      }} />;
    }
    const user = userEvent.setup();
    render(<Fixture />);
    expect(screen.queryByRole("textbox", { name: "Project title" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Edit project title/ }));
    const input = screen.getByRole("textbox", { name: "Project title" });
    expect(input).toHaveClass("tt-control", "tt-focus");
    await user.clear(input);
    await user.type(input, "Updated project");
    expect(props.onSaveProject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Updated project" })).toHaveAttribute("dir", "auto");
    expect(props.onSaveProject).toHaveBeenCalledWith("title", "Updated project");
  });

  it("dismisses edits on Escape and keeps the saved value plus the draft after a failed save", async () => {
    const onSaveProject = vi.fn().mockRejectedValue(new Error("Save failed"));
    const user = userEvent.setup();
    render(<ProjectDetail {...setup({ onSaveProject })} />);
    const trigger = screen.getByRole("button", { name: /Edit project title/ });
    await user.click(trigger);
    let modal = screen.getByRole("dialog");
    await user.type(within(modal).getByRole("textbox"), " draft");
    fireEvent(modal, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSaveProject).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    modal = screen.getByRole("dialog");
    const input = within(modal).getByRole("textbox");
    expect(input).toHaveValue("עיצוב אתר");
    await user.clear(input);
    await user.type(input, "Unsaved title");
    await user.click(within(modal).getByRole("button", { name: "Save" }));
    expect(await within(modal).findByRole("alert")).toHaveTextContent("Save failed");
    expect(input).toHaveValue("Unsaved title");
    expect(trigger).toHaveTextContent("עיצוב אתר");
  });

  it("displays the stored currency and sends both the new currency and the reviewed budget on save", async () => {
    const props = setup();
    const user = userEvent.setup();
    render(<ProjectDetail {...props} />);
    expect(screen.getByText("₪4,800")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Edit budget/ }));
    const amount = screen.getByRole("textbox", { name: "Amount" });
    await user.clear(amount);
    await user.type(amount, "150");
    await user.selectOptions(screen.getByRole("combobox", { name: "Currency" }), "USD");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(props.onSaveProject).toHaveBeenCalledWith("amount", "150", {
      currencyCode: "USD", expected: { amount: "4800 ILS", amountValue: 4800, currencyCode: "ILS" },
    }));
  });

  it("shows each task's own deadline and renders update markers from the saved timeline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, updates: [], events: [
      { id: "event-one", event_type: "subtask_added", target_task_id: 12, source_update_id: "update-one",
        event_title: "Task added", created_at: "2026-08-10T09:00:00Z" },
      { id: "event-two", event_type: "subtask_updated", target_task_id: 12, source_update_id: "update-two",
        event_title: "Task date changed", created_at: "2026-08-24T09:00:00Z",
        old_value: { deadline_date: "2026-08-26T23:59:00-07:00" }, new_value: { deadline_date: "2026-08-27" } },
    ] })));
    render(<ProjectDetail {...setup()} />);
    const task = screen.getByText("Check the footer").closest("li");
    expect(task).not.toBeNull();
    if (!task) throw new Error("Task row missing");
    expect(within(task).getByText("Aug 27").closest(".tt-deadline")).toHaveTextContent("Completed · Aug 27");
    expect(within(task).queryByText(/overdue/)).toBeNull();
    expect(screen.getByText("No date")).toBeVisible();
    expect(await within(task).findByText("From client update")).toBeVisible();
    expect(within(task).getByText("Aug 26 → Aug 27")).toBeVisible();
  });

  it("keeps an owned project reachable with an empty task section after the last task is deleted", () => {
    const [project] = buildWorkspaceProjectGroups([], [{ ...initialTasks[0], deleted_at: "2026-12-10T09:00:00Z" }], false);
    render(<ProjectDetail {...setup({ project })} />);
    expect(screen.getByText("No tasks yet")).toBeVisible();
    expect(screen.getByRole("button", { name: /Add a task/ })).toBeEnabled();
  });

  it("replaces an undone date hint with the earlier active hint and keeps the Undo event in activity", async () => {
    const original = { id: "earlier", event_type: "subtask_updated", target_task_id: 12, source_update_id: "valid",
      event_title: "First date change", created_at: "2026-12-06T09:00:00Z",
      old_value: { deadline_date: "2026-12-09" }, new_value: { deadline_date: "2026-12-10" } };
    const applied = { ...original, id: "later", source_update_id: "undone", event_title: "Moved task date",
      created_at: "2026-12-07T09:00:00Z", old_value: { deadline_date: "2026-12-10" },
      new_value: { deadline_date: "2026-12-14" } };
    const undo = { id: "undo", source_update_id: "undone", event_type: "manual_edit",
      event_title: "Client update undone", created_at: "2026-12-08T09:00:00Z" };
    const history = (...events: unknown[]) => Response.json({ ok: true, updates: [], events });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(history(applied, original))
      .mockResolvedValueOnce(history(undo, applied, original)));

    const props = setup();
    const { rerender } = render(<ProjectDetail {...props} />);
    const row = screen.getByText("Check the footer").closest("li");
    if (!row) throw new Error("Task row missing");
    expect(await within(row).findByText("Dec 10 → Dec 14")).toBeVisible();
    rerender(<ProjectDetail {...props} activityRevision={1} />);
    expect(within(row).queryByText("Dec 10 → Dec 14")).not.toBeInTheDocument();
    expect(await within(row).findByText("Dec 9 → Dec 10")).toBeVisible();
    expect(screen.getByText("Client update undone")).toBeVisible();
    expect(screen.queryByText("Dec 10 → Dec 14")).not.toBeInTheDocument();
  });

  it("offers explicit one-click completion after the last task changes to Done", async () => {
    const props = setup();
    const { rerender } = render(<ProjectDetail {...props} />);
    expect(screen.queryByRole("button", { name: "Mark project done" })).toBeNull();
    const allDone = buildTaskProjectGroups(initialTasks.map((task) => ({ ...task, status: "Done" })))[0];
    rerender(<ProjectDetail {...props} project={allDone} />);
    expect(screen.getByText("All tasks are done. Mark the project as done?")).toBeVisible();
    expect(props.onSaveProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark project done" }));
    await waitFor(() => expect(props.onSaveProject).toHaveBeenCalledWith("status", "Done"));
    rerender(<ProjectDetail {...props} project={{ ...allDone, status: "Done" }} />);
    expect(screen.queryByText("All tasks are done. Mark the project as done?")).toBeNull();
  });
});

it("uses the shared history dialog and announces loading once, then shows a retryable failure", () => {
  const state = { isOpen: true, project: setup().project, isLoading: true, error: null, updates: [], events: [] };
  const onRefresh = vi.fn();
  const { rerender } = render(<ProjectUpdateHistoryModal state={state} onClose={vi.fn()} onRefresh={onRefresh} />);
  expect(screen.getByRole("dialog", { name: "Project update history" })).toHaveClass("tt-dialog");
  expect(screen.getByRole("status")).toHaveTextContent("Loading update history");
  expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
  rerender(<ProjectUpdateHistoryModal state={{ ...state, isLoading: false, error: "Try later" }} onClose={vi.fn()} onRefresh={onRefresh} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Try later");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

it("names both projects and standalone tasks in mixed bulk confirmations", () => {
  expect(describeBulkTargets([{ kind: "project", projectId: id }, { kind: "legacy_task_group", taskIds: [1, 2] }]))
    .toBe("1 project and 2 tasks");
});

it("saves a cleared task due date through the shared date dialog", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(<ProjectDetailEditor editor={{ title: "Edit task due date", kind: "date", label: "Task due date",
    value: "2027-01-12", onSave: vi.fn() }} busy={false} error="" onSave={onSave} onCancel={vi.fn()} />);
  await user.click(screen.getByLabelText("Task due date"));
  const picker = screen.getByRole("dialog", { name: "Choose task due date" });
  await user.click(within(picker).getByRole("button", { name: "Clear" }));
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toHaveAttribute("data-variant", "primary");
  await user.click(save);
  expect(onSave).toHaveBeenCalledWith("", "");
});
