// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { ClientProjectView } from "./client-project-view";
import type { ClientProjectProjection } from "@/lib/share/client-share-projection-contracts";

function minimalProjection(overrides: Partial<ClientProjectProjection> = {}): ClientProjectProjection {
  return {
    title: null,
    subtitle: null,
    status: null,
    targetDate: null,
    contentDirection: "auto",
    commentsEnabled: false,
    progress: null,
    latestUpdate: null,
    tasks: [],
    resources: [],
    ...overrides,
  };
}

function clientTask(
  overrides: Partial<ClientProjectProjection["tasks"][number]> = {}
): ClientProjectProjection["tasks"][number] {
  return {
    title: "Task",
    publicGroup: "in_progress",
    workflowStatus: "in_progress",
    waitingForClientFeedback: false,
    ...overrides,
  };
}

describe("ClientProjectView - strict-projection-only, no private dashboard data", () => {
  it("accepts only the strict projection shape and renders nothing beyond it -- no Project/userId/secret/dashboard chrome can leak because none is ever passed", () => {
    const projection = minimalProjection({
      title: "Website launch",
      status: "in_progress",
      progress: { completed: 1, total: 2, percent: 50 },
      tasks: [clientTask({ title: "Design hero", publicGroup: "completed", workflowStatus: "completed" })],
    });

    const { container } = render(<ClientProjectView projection={projection} />);

    const text = container.textContent ?? "";
    for (const forbidden of ["userId", "projectId", "secret", "amount", "priority", "Urgent"]) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe("ClientProjectView - empty states", () => {
  it("renders only the footer when every field is null/empty -- no title, subtitle, progress, update, tasks, or resources section", () => {
    render(<ClientProjectView projection={minimalProjection()} />);

    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Progress")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Latest update")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Tasks")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Attachments")).not.toBeInTheDocument();
    expect(screen.getByText("Shared securely via Text2Task.")).toBeInTheDocument();
  });
});

describe("ClientProjectView - LTR / RTL / auto direction", () => {
  it.each([
    { contentDirection: "auto", title: null, taskTitle: "123 …", expected: "ltr" },
    { contentDirection: "auto", title: "Website launch", taskTitle: "עיצוב", expected: "ltr" },
    { contentDirection: "auto", title: "סטודיו גפן — אתר תדמית", taskTitle: "Write API docs", expected: "rtl" },
    { contentDirection: "auto", title: "123 …", taskTitle: "עיצוב API", expected: "rtl" },
    { contentDirection: "ltr", title: "השקת אתר", taskTitle: "עיצוב", expected: "ltr" },
    { contentDirection: "rtl", title: "Website launch", taskTitle: "Design hero", expected: "rtl" },
  ] as const)(
    "sets $expected direction for $contentDirection with title $title and task $taskTitle",
    ({ contentDirection, title, taskTitle, expected }) => {
      const projection = minimalProjection({ contentDirection, title, tasks: [clientTask({ title: taskTitle })] });
      const { container } = render(<ClientProjectView projection={projection} />);

      expect(container.querySelector(".tt-client-share")).toHaveAttribute("dir", expected);
      expect(screen.getByText(taskTitle).matches('bdi[dir="auto"]')).toBe(true);
    },
  );

  it("isolates mixed text without setting a different direction on the header and task rows", () => {
    const projection = minimalProjection({ title: "סטודיו גפן — Website 2", ownerDisplayName: "Studio גפן",
      lastUpdatedAt: "2026-12-09T12:00:00Z", status: "in_progress", progress: { completed: 1, total: 2, percent: 50 },
      tasks: [clientTask({ title: "Build אתר (v2)", workflowStatus: "in_review" })] });
    const { container } = render(<ClientProjectView projection={projection} />);
    const root = container.querySelector(".tt-client-share");
    expect(root).toHaveAttribute("dir", "rtl");
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveAttribute("dir");
    expect(screen.getByText("סטודיו גפן — Website 2").matches('bdi[dir="auto"]')).toBe(true);
    expect(screen.getByText("Studio גפן").matches('bdi[dir="auto"]')).toBe(true);
    expect(screen.getByText(/last updated/i).matches('bdi[dir="ltr"]')).toBe(true);
    expect(root).toContainElement(screen.getByRole("progressbar"));
    const task = screen.getByText("Build אתר (v2)");
    expect(task.matches('bdi[dir="auto"]')).toBe(true);
    expect(task.closest("li")?.querySelector(".tt-client-task-badges")).toHaveTextContent("In review");
  });
});

describe("ClientProjectView - header visibility", () => {
  it("renders title only when present", () => {
    render(<ClientProjectView projection={minimalProjection({ title: "Website launch" })} />);
    expect(screen.getByRole("heading", { level: 1, name: "Website launch" })).toBeInTheDocument();
  });

  it("renders subtitle only when present", () => {
    render(<ClientProjectView projection={minimalProjection({ subtitle: "A quick refresh" })} />);
    expect(screen.getByText("A quick refresh")).toBeInTheDocument();
  });

  it("renders the safe status label, never a raw internal status", () => {
    render(<ClientProjectView projection={minimalProjection({ status: "not_started" })} />);
    expect(screen.getByText("Not started")).toBeInTheDocument();
  });

  it("renders the target date when present", () => {
    const { container } = render(<ClientProjectView projection={minimalProjection({ targetDate: "2026-09-01" })} />);
    expect(container.querySelector("time[datetime='2026-09-01']")).toBeVisible();
  });

  it("shows the published owner and last-updated date alongside the public footer", () => {
    render(<ClientProjectView projection={minimalProjection({
      title: "Website launch", ownerDisplayName: "Studio North", lastUpdatedAt: "2026-12-09T12:00:00Z",
    })} publicId="fixture-public-id" />);
    expect(screen.getByText("Studio North")).toBeVisible();
    expect(screen.getByText(/last updated/i).querySelector("time")).toHaveAttribute("datetime", "2026-12-09T12:00:00.000Z");
    expect(screen.getByText("Shared securely via Text2Task.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Try Text2Task free" })).toHaveAttribute("href", "/signup");
  });
});

describe("ClientProjectView - progress", () => {
  it("renders the completed/total count and exposes progress to assistive technology", () => {
    render(
      <ClientProjectView projection={minimalProjection({ progress: { completed: 3, total: 5, percent: 60 } })} />
    );

    expect(screen.getByLabelText("Progress")).toBeInTheDocument();
    expect(screen.getByText("3 of 5 complete")).toBeInTheDocument();
    const progress = screen.getByRole("progressbar", { name: "Project progress" });
    expect(progress).toHaveAttribute("value", "3");
    expect(progress).toHaveAttribute("max", "5");
  });

  it("omits the progress section entirely when progress is null (never a fabricated 0/0)", () => {
    render(<ClientProjectView projection={minimalProjection({ progress: null })} />);
    expect(screen.queryByLabelText("Progress")).not.toBeInTheDocument();
  });
});

describe("ClientProjectView - latest update", () => {
  it("renders the update body when present", () => {
    render(
      <ClientProjectView
        projection={minimalProjection({ latestUpdate: { body: "Kickoff went great.", publishedAt: "2026-08-01T00:00:00Z" } })}
      />
    );
    expect(screen.getByLabelText("Latest update")).toBeInTheDocument();
    expect(screen.getByText("Kickoff went great.")).toBeInTheDocument();
  });
});

describe("ClientProjectView - task groups", () => {
  function groupLabelForTask(title: string): string | null {
    const item = screen.getByText(title).closest("li");
    const list = item?.parentElement;
    return list?.previousElementSibling?.textContent ?? null;
  }

  it("groups tasks by canonical workflow, not publicGroup", () => {
    const projection = minimalProjection({
      tasks: [
        clientTask({ title: "Done task", publicGroup: "coming_up", workflowStatus: "completed" }),
        clientTask({ title: "Upcoming task", publicGroup: "completed", workflowStatus: "not_started" }),
        clientTask({ title: "Active task", publicGroup: "coming_up", workflowStatus: "in_progress" }),
        clientTask({ title: "Review task", publicGroup: "coming_up", workflowStatus: "in_review" }),
        clientTask({
          title: "Blocked task",
          publicGroup: "coming_up",
          workflowStatus: "in_review",
          waitingForClientFeedback: true,
        }),
      ],
    });

    render(<ClientProjectView projection={projection} />);

    expect(groupLabelForTask("Done task")).toBe("Completed");
    expect(groupLabelForTask("Active task")).toBe("In progress");
    expect(groupLabelForTask("Review task")).toBe("In review");
    expect(groupLabelForTask("Upcoming task")).toBe("Coming up");
    expect(groupLabelForTask("Blocked task")).toBe("Waiting for your feedback");
  });

  it("renders the Production incident shape correctly even if every task publicGroup is stale coming_up", () => {
    const projection = minimalProjection({
      progress: { completed: 2, total: 6, percent: 33 },
      tasks: [
        clientTask({
          title: "Review the final homepage design",
          publicGroup: "coming_up",
          workflowStatus: "completed",
        }),
        clientTask({
          title: "Update the pricing section with the approved plans",
          publicGroup: "coming_up",
          workflowStatus: "completed",
        }),
        clientTask({
          title: "Check all contact and signup forms",
          publicGroup: "coming_up",
          workflowStatus: "in_progress",
        }),
        clientTask({
          title: "Test the website on mobile and desktop",
          publicGroup: "coming_up",
          workflowStatus: "in_review",
        }),
        clientTask({
          title: "Send the final version to the client for approval",
          publicGroup: "coming_up",
          workflowStatus: "not_started",
        }),
        clientTask({
          title: "Publish the website and confirm everything is working",
          publicGroup: "coming_up",
          workflowStatus: "not_started",
        }),
      ],
    });

    render(<ClientProjectView projection={projection} />);

    expect(screen.getByText("2 of 6 complete")).toBeInTheDocument();
    expect(groupLabelForTask("Review the final homepage design")).toBe("Completed");
    expect(groupLabelForTask("Update the pricing section with the approved plans")).toBe("Completed");
    expect(groupLabelForTask("Check all contact and signup forms")).toBe("In progress");
    expect(groupLabelForTask("Test the website on mobile and desktop")).toBe("In review");
    expect(groupLabelForTask("Send the final version to the client for approval")).toBe("Coming up");
    expect(groupLabelForTask("Publish the website and confirm everything is working")).toBe("Coming up");
  });

  it("renders distinct canonical workflow labels independently from publicGroup", () => {
    const projection = minimalProjection({
      tasks: [
        clientTask({ title: "Review task", publicGroup: "in_progress", workflowStatus: "in_review" }),
        clientTask({ title: "Urgent task", publicGroup: "in_progress", workflowStatus: "urgent" }),
        clientTask({ title: "Upcoming task", publicGroup: "coming_up", workflowStatus: "not_started" }),
      ],
    });

    render(<ClientProjectView projection={projection} />);

    expect(screen.getAllByText("In review").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Urgent").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not started").length).toBeGreaterThan(0);
  });

  it("renders unknown task status as neutral status unavailable, not in progress", () => {
    const projection = minimalProjection({
      tasks: [clientTask({ title: "Blocked future task", publicGroup: "in_progress", workflowStatus: "unknown" })],
    });

    render(<ClientProjectView projection={projection} />);

    expect(groupLabelForTask("Blocked future task")).toBe("Status unavailable");
    expect(screen.getAllByText("Status unavailable")).toHaveLength(2);
    expect(screen.queryByText("In progress")).not.toBeInTheDocument();
  });

  it("omits the Waiting for client feedback group entirely when no task has it, per the redesign's 'only if applicable' rule", () => {
    const projection = minimalProjection({
      tasks: [
        clientTask({ title: "Active task", publicGroup: "in_progress", workflowStatus: "in_progress" }),
        clientTask({ title: "Done task", publicGroup: "completed", workflowStatus: "completed" }),
      ],
    });

    render(<ClientProjectView projection={projection} />);
    expect(screen.queryByText("Waiting for your feedback")).not.toBeInTheDocument();
  });

  it("shows a 'Feedback needed' badge only for tasks with waitingForClientFeedback true", () => {
    const projection = minimalProjection({
      tasks: [
        clientTask({
          title: "Needs feedback",
          publicGroup: "waiting_for_feedback",
          workflowStatus: "in_review",
          waitingForClientFeedback: true,
        }),
        clientTask({ title: "No feedback needed", publicGroup: "in_progress" }),
      ],
    });

    render(<ClientProjectView projection={projection} />);

    const needsFeedbackItem = screen.getByText("Needs feedback").closest("li");
    const noFeedbackItem = screen.getByText("No feedback needed").closest("li");
    expect(needsFeedbackItem).toHaveTextContent("Feedback needed");
    expect(noFeedbackItem).not.toHaveTextContent("Feedback needed");
  });

  it("omits the Tasks section entirely when there are no mapped tasks", () => {
    render(<ClientProjectView projection={minimalProjection({ tasks: [] })} />);
    expect(screen.queryByLabelText("Tasks")).not.toBeInTheDocument();
  });
});

describe("ClientProjectView - resources", () => {
  it("renders a link resource as an anchor with target=_blank and safe rel attributes, never auto-fetching a preview", () => {
    const projection = minimalProjection({
      resources: [{ kind: "link", label: "Brand guide", url: "https://example.com/brand-guide" }],
    });

    render(<ClientProjectView projection={projection} />);

    const link = screen.getByRole("link", { name: "Brand guide" });
    expect(link).toHaveAttribute("href", "https://example.com/brand-guide");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");

    // Explicit per-token regression coverage -- order-independent, so a
    // future reordering of the rel string cannot silently drop one.
    const relTokens = (link.getAttribute("rel") ?? "").split(" ");
    expect(relTokens).toContain("noopener");
    expect(relTokens).toContain("noreferrer");
    expect(relTokens).toContain("nofollow");
  });

  it("without a publicId (e.g. the owner's own authenticated Preview, which has no Client Share session cookie to authorize the file route), a FILE resource falls back to the original inert-label rendering -- never a broken/unauthorizable link", () => {
    const projection = minimalProjection({
      resources: [
        { kind: "file", label: "Final logo", canDownload: true, fileRef: "final-logo-ref" },
        { kind: "file", label: "Draft brief", canDownload: false, fileRef: "draft-brief-ref" },
      ],
    });

    render(<ClientProjectView projection={projection} />);

    expect(screen.getByText("Final logo")).toBeInTheDocument();
    expect(screen.getByText("(downloadable)")).toBeInTheDocument();
    expect(screen.getByText("Draft brief")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Final logo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Draft brief" })).not.toBeInTheDocument();
  });

  it("omits the Attachments section entirely when there are no mapped resources", () => {
    render(<ClientProjectView projection={minimalProjection({ resources: [] })} />);
    expect(screen.queryByLabelText("Attachments")).not.toBeInTheDocument();
  });
});

describe("ClientProjectView - PHASE 4C FILE attachment affordance (publicId provided, the real public /share route)", () => {
  const PUBLIC_ID = "abcdefgh12345678ijklmnop";

  // (A) LINK resource still renders as an external link, unchanged, even
  // when publicId is provided alongside FILE resources.
  it("(A) LINK resource still renders as a real external anchor when publicId is also provided", () => {
    const projection = minimalProjection({
      resources: [
        { kind: "link", label: "Brand guide", url: "https://example.com/brand-guide" },
        { kind: "file", label: "Final logo", canDownload: false, fileRef: "abc123" },
      ],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    const link = screen.getByRole("link", { name: "Brand guide" });
    expect(link).toHaveAttribute("href", "https://example.com/brand-guide");
    expect(link).toHaveAttribute("target", "_blank");
  });

  // (B) FILE resource renders an "Open file" affordance when canDownload
  // is false.
  it("(B) FILE resource renders an 'Open file' link when canDownload is false", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "abc123" }],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    expect(screen.getByText("Draft brief")).toBeInTheDocument();
    const action = screen.getByRole("link", { name: "Open file" });
    expect(action).toBeInTheDocument();
    expect(action).toHaveAttribute("target", "_blank");
    const relTokens = (action.getAttribute("rel") ?? "").split(" ");
    expect(relTokens).toContain("noopener");
    expect(relTokens).toContain("noreferrer");
    expect(relTokens).toContain("nofollow");
  });

  // (C) FILE href is exactly /api/share/<publicId>/resources/<encoded fileRef>.
  it("(C) FILE action href is exactly /api/share/<publicId>/resources/<encoded fileRef>", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "abc123" }],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    const action = screen.getByRole("link", { name: "Open file" });
    expect(action).toHaveAttribute("href", `/api/share/${PUBLIC_ID}/resources/abc123`);
  });

  it("(C) both publicId and fileRef are percent-encoded into the href, never interpolated raw", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "weird/ref?a=b" }],
    });

    render(<ClientProjectView projection={projection} publicId="weird/id?x=y" />);

    const action = screen.getByRole("link", { name: "Open file" });
    expect(action).toHaveAttribute(
      "href",
      `/api/share/${encodeURIComponent("weird/id?x=y")}/resources/${encodeURIComponent("weird/ref?a=b")}`
    );
  });

  // (D) no resourceId/storage_path/internal filename appears anywhere in
  // the rendered output -- the component never receives them in the
  // first place (structural guarantee), asserted here against the
  // rendered DOM directly.
  it("(D) never renders a resourceId, storage_path, or internal filename -- only the public label and the public fileRef appear", () => {
    const projection = minimalProjection({
      resources: [
        {
          kind: "file",
          label: "Draft brief",
          canDownload: true,
          fileRef: "PUBLIC_SAFE_FILE_REF_VALUE",
        },
      ],
    });

    const { container } = render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    const html = container.innerHTML;
    for (const forbidden of [
      "storage_path",
      "TOXIC_INTERNAL_FILENAME",
      "resourceId",
      "task_resources",
      "supabase.co",
    ]) {
      expect(html).not.toContain(forbidden);
    }
    // The one identifier that IS expected to appear is the opaque,
    // already-public fileRef itself (inside the constructed href) --
    // confirming the assertions above are meaningful, not vacuous.
    expect(html).toContain("PUBLIC_SAFE_FILE_REF_VALUE");
  });

  // (E) NOTE never renders, even defensively, even if an unexpected
  // resource kind somehow reached this component.
  it("(E) an unexpected resource kind (e.g. a hypothetical 'note') renders nothing -- not coerced into the file branch", () => {
    const projection = minimalProjection({
      resources: [
        { kind: "note", label: "TOXIC_NOTE_SHOULD_NEVER_RENDER" } as unknown as ClientProjectProjection["resources"][number],
      ],
    });

    const { container } = render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    expect(container.textContent ?? "").not.toContain("TOXIC_NOTE_SHOULD_NEVER_RENDER");
  });

  // (F) malformed/missing fileRef does not create a broken public link --
  // falls back to inert rendering instead of an href pointing at
  // ".../resources/" or ".../resources/undefined".
  it("(F) an empty-string fileRef does not create a broken link -- falls back to inert rendering", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "" }],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    expect(screen.getByText("Draft brief")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
  });

  it("(F) an empty-string publicId does not create a broken link -- falls back to inert rendering", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "abc123" }],
    });

    render(<ClientProjectView projection={projection} publicId="" />);

    expect(screen.getByText("Draft brief")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open file" })).not.toBeInTheDocument();
  });

  // (G) canDownload=true: the established Content-Disposition semantic
  // (server-side "attachment", a Save-As prompt) is reflected accurately
  // by "Download" action text -- never claiming more than that.
  it("(G) canDownload=true renders a 'Download' action pointing at the same file endpoint", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Final logo", canDownload: true, fileRef: "abc123" }],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    const action = screen.getByRole("link", { name: "Download" });
    expect(action).toHaveAttribute("href", `/api/share/${PUBLIC_ID}/resources/abc123`);
    expect(screen.queryByRole("link", { name: "Open file" })).not.toBeInTheDocument();
  });

  // (H) canDownload=false: "Open file" action, matching the established
  // "opens/previews inline, no forced download prompt" semantic.
  it("(H) canDownload=false renders an 'Open file' action, not 'Download'", () => {
    const projection = minimalProjection({
      resources: [{ kind: "file", label: "Draft brief", canDownload: false, fileRef: "abc123" }],
    });

    render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    expect(screen.getByRole("link", { name: "Open file" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
  });

  // (I) RTL/dir=auto/public layout remains unchanged with publicId and
  // FILE actions present.
  it("(I) RTL/dir and overall layout are unaffected by the new FILE action -- dir attribute and section landmarks still render correctly", () => {
    const label = "מסמך עיצוב v2.pdf";
    const projection = minimalProjection({
      contentDirection: "rtl",
      title: "השקת אתר",
      resources: [{ kind: "file", label, canDownload: false, fileRef: "abc123" }],
    });

    const { container } = render(<ClientProjectView projection={projection} publicId={PUBLIC_ID} />);

    expect(container.querySelector('[dir="rtl"]')).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Attachments" })).toBeInTheDocument();
    expect(screen.getByText(label).matches("bdi[dir=auto]")).toBe(true);
    expect(screen.getByRole("link", { name: "Open file" })).toBeInTheDocument();
  });
});

describe("ClientProjectView - mobile-safe semantic structure", () => {
  it("uses labeled <section> landmarks for each present content block", () => {
    const projection = minimalProjection({
      progress: { completed: 1, total: 2, percent: 50 },
      latestUpdate: { body: "Update body", publishedAt: "2026-08-01T00:00:00Z" },
      tasks: [clientTask({ title: "Task one", publicGroup: "completed", workflowStatus: "completed" })],
      resources: [{ kind: "link", label: "Link one", url: "https://example.com" }],
    });

    render(<ClientProjectView projection={projection} />);

    for (const name of ["Progress", "Latest update", "Tasks", "Attachments"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
  });

  it("Phase 7D: each section label is a real heading, not merely a styled span", () => {
    const projection = minimalProjection({
      progress: { completed: 1, total: 2, percent: 50 },
      latestUpdate: { body: "Update body", publishedAt: "2026-08-01T00:00:00Z" },
      tasks: [clientTask({ title: "Task one", publicGroup: "completed", workflowStatus: "completed" })],
      resources: [{ kind: "link", label: "Link one", url: "https://example.com" }],
    });

    render(<ClientProjectView projection={projection} />);

    for (const name of ["Progress", "Latest update", "Tasks", "Attachments"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("Phase 7D: task titles and resource labels carry dir=\"auto\" for per-item bidi-safe rendering", () => {
    const projection = minimalProjection({
      tasks: [clientTask({ title: "עיצוב דף הבית" })],
      resources: [{ kind: "link", label: "מסמך תכנון", url: "https://example.com" }],
    });

    render(<ClientProjectView projection={projection} />);

    expect(screen.getByText("עיצוב דף הבית")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("מסמך תכנון")).toHaveAttribute("dir", "auto");
  });

  it("Phase 7D: a long unbroken task title does not force horizontal overflow (overflowWrap guard)", () => {
    const longTitle = "a".repeat(200);
    const projection = minimalProjection({
      tasks: [clientTask({ title: longTitle })],
    });

    render(<ClientProjectView projection={projection} />);

    const titleEl = screen.getByText(longTitle);
    expect(titleEl.style.overflowWrap).toBe("anywhere");
  });
});
