// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getIncomeAnalytics } from "@/lib/tasks/get-income-analytics";
import { getPaidCompletedProgress } from "../dashboard-helpers";
import DashboardOverviewV3 from "./dashboard-overview-v3";
import { buildPriorityProjectSummary } from "./dashboard-priority-work-utils";

it("links from the Today header to Projects and leaves request creation out of the header", () => {
  render(
    <DashboardOverviewV3
      openTasks={0}
      highPriority={0}
      doneTasks={0}
      progress={getPaidCompletedProgress([])}
      priorityWork={buildPriorityProjectSummary([])}
      activeTasks={[]}
      analytics={getIncomeAnalytics([])}
      userEmail="alex@example.com"
      onGoToExtract={vi.fn()}
      onGoToTasks={vi.fn()}
    />,
  );

  const link = screen.getByRole("link", { name: "Open Projects" });
  expect(link).toHaveAttribute("href", "/dashboard?view=tasks");
  const heading = screen.getByRole("heading", { name: /Welcome back/ });
  expect(heading.closest("header")).toContainElement(link);
  expect(screen.queryByRole("button", { name: /extract new request/i })).toBeNull();
});
