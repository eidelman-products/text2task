// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExtractWorkspace from "../extract-workspace";

afterEach(() => vi.unstubAllGlobals());

it("saves only checked tasks and sends each selected task's own due date", async () => {
  const submit = vi.fn();
  const requestRoute = vi.fn(async (input: string, request?: RequestInit) => {
    if (input === "/api/extract") {
      return Response.json({ project: {
        client_name: "Studio Gefen", amount: "500 USD", deadline_review_quote: "by next Friday",
        deadline_review_date: "2026-12-11",
      }, tasks: [
        { client_name: "Studio Gefen", task_title: "Send draft", deadline_date: "2026-12-10", deadline_text: "Dec 10" },
        { client_name: "Studio Gefen", task_title: "Replace banner", deadline_date: "2026-12-31", deadline_text: "Dec 31" },
      ] });
    }
    if (input === "/api/projects/import") {
      if (typeof request?.body !== "string") throw new Error("Missing import payload");
      submit(JSON.parse(request.body));
      return Response.json({ createdTasks: [] });
    }
    return Response.json({ plan: "free", used: 0, allowance: 30, actionsLeft: 30, resetAt: null, creditBalance: 0, nearestExpiry: null });
  });
  vi.stubGlobal("fetch", requestRoute);
  render(<ExtractWorkspace plan="free" existingTasks={[]} fetchTasksFromServer={async () => []}
    onTasksSaved={vi.fn()} onGoToTasks={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Try a sample message" }));
  await user.click(screen.getByRole("button", { name: "Extract tasks" }));
  await screen.findByRole("heading", { name: "Review before saving" });
  expect(screen.getByText("$500")).toBeVisible();
  await user.click(screen.getByText("Fri, Dec 11"));
  expect(screen.getByLabelText("Project deadline")).toHaveValue("2026-12-11");
  await user.click(screen.getByRole("checkbox", { name: "Replace banner" }));
  expect(screen.getByRole("checkbox", { name: "Replace banner" })).not.toBeChecked();
  expect(screen.getByLabelText("Project name").getAttribute("value")).toContain("Studio Gefen");
  await user.click(screen.getByRole("button", { name: "Save project" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  const saved = JSON.stringify(submit.mock.calls[0][0]);
  expect(saved).toContain("Send draft");
  expect(saved).not.toContain('"task_title":"Replace banner"');
  expect(saved).toContain('"deadline_text":"2026-12-10"');
  expect(requestRoute.mock.calls.filter(([path]) => path.startsWith("/api/tasks/suggest"))).toHaveLength(0);
});
