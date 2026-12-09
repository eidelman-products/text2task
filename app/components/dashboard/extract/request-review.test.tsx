// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExtractWorkspace from "../extract-workspace";
import type { TaskRow } from "../tasks/task-types";
import { todayDateOnly } from "@/lib/tasks/date-only";

afterEach(() => vi.unstubAllGlobals());

const company = "Studio Gefen";
const tasks = [
  { client_name: company, task_title: "Send draft", deadline_date: "2026-12-10", deadline_text: "Dec 10" },
  { client_name: company, task_title: "Replace banner", deadline_date: "2026-12-31", deadline_text: "Dec 31" },
];
const existingTasks: TaskRow[] = [{
  id: 71, client: { id: "stored-client", name: "Sweet Corner Bakery" }, task: "Earlier work",
  amount: "", deadline: "", priority: "Medium", status: "Done", source: "manual",
}];

async function startReview(text: string, result: unknown, existing: TaskRow[] = []) {
  const submit = vi.fn();
  const requestRoute = vi.fn(async (input: string, request?: RequestInit) => {
    if (input === "/api/extract") return Response.json(result);
    if (input === "/api/projects/import") {
      if (typeof request?.body !== "string") throw new Error("Missing import payload");
      submit(JSON.parse(request.body));
      return Response.json({ createdTasks: [] });
    }
    return Response.json({ plan: "free", used: 0, allowance: 30, actionsLeft: 30, resetAt: null, creditBalance: 0, nearestExpiry: null });
  });
  vi.stubGlobal("fetch", requestRoute);
  const { container } = render(<ExtractWorkspace plan="free" existingTasks={existing} fetchTasksFromServer={async () => []}
    onTasksSaved={vi.fn()} onGoToTasks={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("textbox", { name: "Client message" }));
  await user.paste(text);
  await user.click(screen.getByRole("button", { name: "Extract tasks" }));
  await screen.findByRole("heading", { name: "Review before saving" });
  return { user, submit, requestRoute, container };
}

it("links grounded source snippets and result fields on hover and keyboard focus", async () => {
  const { user, container } = await startReview(
    "Maya at Studio Gefen. Send the draft by Dec 10. Replace banner. Budget is $500.",
    { project: { client_name: company, contact_name: "Maya", amount: "500 USD" }, tasks },
  );
  const source = container.querySelector(".tt-review-source-desktop");
  if (!(source instanceof HTMLElement)) throw new Error("Original message missing");
  const original = within(source);
  const taskButton = screen.getByRole("button", { name: "Edit task name: Send draft" });
  const taskMark = original.getByRole("button", { name: "draft" });
  expect(taskMark).toHaveAttribute("data-review-kind", "task");
  await user.hover(taskMark);
  expect(taskButton.parentElement).toHaveAttribute("data-linked", "true");
  await user.unhover(taskMark);
  expect(taskButton.parentElement).toHaveAttribute("data-linked", "false");

  const date = original.getByRole("button", { name: "Dec 10" });
  const chip = screen.getByRole("button", { name: "Dec 10 for Send draft" });
  expect(date).toHaveAttribute("data-review-kind", "date");
  await user.hover(chip);
  expect(date).toHaveAttribute("data-linked", "true");
  await user.click(date);
  expect(chip).toHaveFocus();
  expect(date).toHaveAttribute("data-linked", "true");
  expect(original.getByRole("button", { name: "$500" })).toHaveAttribute("data-review-kind", "budget");
  const contact = original.getByRole("button", { name: "Maya" });
  await user.hover(contact);
  expect(contact).toHaveAttribute("data-review-kind", "client");
  const linkedContact = container.querySelector('[id$="-contact"]');
  expect(linkedContact).toHaveTextContent("Maya");
  expect(linkedContact).toHaveAttribute("data-linked", "true");
});

it("keeps ambiguity unselected, confirms the client explicitly, and saves chosen fields without the omitted task", async () => {
  const client = "Sweet Corner Bakery";
  const { user, submit, requestRoute } = await startReview(
    "Maya at Sweet Corner Bakery. Send draft by Dec 10. Replace banner. Budget is 500 USD or EUR. Final delivery by next Friday.",
    {
      project: { title: "Website", client_name: client, contact_name: "Maya", amount: "500 USD",
        deadline_sources: [{ quotes: ["Final delivery by next Friday"], choices: ["2026-12-11", "2026-12-18"] }] },
      tasks: tasks.map((task) => ({ ...task, client_name: client })),
    },
    existingTasks,
  );
  expect(screen.getByRole("heading", { name: "3 things to confirm" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Deadline Add date" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Budget Add budget" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Save project · 2 tasks · use defaults" })).toBeEnabled();
  expect(screen.getByRole("heading", { name: "3 things to confirm" }).parentElement?.querySelector("blockquote")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Fri, Dec 18" }));
  await user.click(screen.getByRole("button", { name: "€500" }));
  expect(screen.getByRole("button", { name: "Deadline Dec 18" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Budget €500" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "1 thing to confirm" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Yes" }));
  expect(screen.getByText("Existing client")).toBeVisible();
  expect(screen.queryByRole("heading", { name: /things? to confirm/ })).not.toBeInTheDocument();

  await user.click(screen.getByRole("checkbox", { name: "Replace banner" }));
  await user.click(screen.getByRole("button", { name: /Edit project name/ }));
  expect(screen.getByRole("textbox", { name: "Project name" })).toHaveValue("Sweet Corner Bakery · Website");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save project · 1 task" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    projects: [expect.objectContaining({ project: expect.objectContaining({
      client_name: client, amount: "500 EUR", deadline_date: "2026-12-18",
      subtasks: [expect.objectContaining({ task_title: "Send draft", deadline_text: "2026-12-10" })],
    }) })],
  }));
  expect(requestRoute.mock.calls.filter(([path]) => path.startsWith("/api/tasks/suggest"))).toHaveLength(0);
});

it("prompts once to apply the chosen project deadline and updates only the selected tasks", async () => {
  const { user, submit } = await startReview(
    "Send draft by Dec 10. Replace banner. Final delivery by next Friday.",
    { project: { client_name: company, deadline_review_quote: "by next Friday", deadline_review_date: "2026-12-11" }, tasks },
  );
  await user.click(screen.getByRole("checkbox", { name: "Replace banner" }));
  await user.click(screen.getByRole("button", { name: "Fri, Dec 11" }));
  await user.click(screen.getByRole("button", { name: "Apply to all tasks" }));
  expect(screen.getByRole("button", { name: "Dec 11 for Send draft" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Dec 31 for Replace banner" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Deadline Dec 11" }));
  const datePicker = screen.getByRole("dialog", { name: "Project deadline" });
  await user.click(within(datePicker).getByRole("button", { name: "Today" }));
  expect(screen.queryByRole("button", { name: "Apply to all tasks" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save project · 1 task" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    projects: [expect.objectContaining({ project: expect.objectContaining({ deadline_date: todayDateOnly(),
      subtasks: [expect.objectContaining({ deadline_text: "2026-12-11" })],
    }) })],
  }));
});

it("requires a distinct name when the user chooses to create a new client", async () => {
  const client = "Sweet Corner Bakery";
  const { user, submit } = await startReview("Sweet Corner Bakery. Send draft.", {
    project: { client_name: client },
    tasks: [{ ...tasks[0], client_name: client }],
  }, existingTasks);
  await user.click(screen.getByRole("button", { name: "New client" }));
  const name = screen.getByRole("textbox", { name: "Client" });
  expect(name).toHaveValue("");
  await user.click(name);
  await user.paste(client);
  await user.click(screen.getByRole("button", { name: "Save project · 1 task" }));
  expect(submit).not.toHaveBeenCalled();
  await user.clear(name);
  await user.paste("Sweet Corner Bakery East");
  await user.click(screen.getByRole("button", { name: "Save project · 1 task" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    projects: [expect.objectContaining({ project: expect.objectContaining({ client_name: "Sweet Corner Bakery East" }) })],
  }));
});

it("saves unresolved optional decisions as blank instead of inheriting extracted defaults", async () => {
  const { user, submit } = await startReview(
    "Send draft on Dec 10 or Dec 12. Budget is $500 or $700. Final delivery by next Friday.",
    { project: { client_name: "Sweet Corner Bakery", amount: "500 USD", deadline_text: "2026-12-18", deadline_sources: [
      { task_index: 0, quotes: ["Send draft on Dec 10 or Dec 12"], choices: ["2026-12-10", "2026-12-12"] },
      { quotes: ["Final delivery by next Friday"], choices: ["2026-12-11", "2026-12-18"] },
    ] }, tasks: [{ ...tasks[0], client_name: "Sweet Corner Bakery", amount: "500 USD" }] },
    existingTasks,
  );
  expect(screen.getByRole("heading", { name: "4 things to confirm" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Add date for Send draft" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save project · 1 task · use defaults" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    projects: [expect.objectContaining({ project: expect.objectContaining({ amount: "", deadline_date: null, deadline_text: "",
      subtasks: [expect.objectContaining({ amount: "", deadline_text: "" })],
    }) })],
  }));
});
