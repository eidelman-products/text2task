// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import HomepageLiveDemoClient, {
  HOMEPAGE_LIVE_DEMO_SAMPLES,
} from "./HomepageLiveDemoClient";

const VALID_PUBLIC_TOKEN = "a".repeat(43);
const VALID_IDEMPOTENCY_TOKEN = "b".repeat(43);
const CHALLENGE_TOKEN = "challenge-token";
const ORIGIN = "https://text2task.test";

const analyticsMocks = vi.hoisted(() => ({
  trackLiveDemoExampleClick: vi.fn(),
  trackLiveDemoSubmit: vi.fn(),
  trackLiveDemoSuccess: vi.fn(),
}));

const turnstileMocks = vi.hoisted(() => ({
  adapter: {
    execute: vi.fn(async () => "challenge-token"),
    reset: vi.fn(),
    dispose: vi.fn(),
  },
  createHomepageDemoTurnstileAdapter: vi.fn(),
}));

vi.mock("@/lib/analytics/events", () => analyticsMocks);

vi.mock("./homepage-demo-turnstile.client", () => ({
  HomepageDemoTurnstileClientError: class HomepageDemoTurnstileClientError extends Error {
    readonly code: string;

    constructor(code: string) {
      super("Homepage Demo challenge is unavailable.");
      this.name = "HomepageDemoTurnstileClientError";
      this.code = code;
    }
  },
  createHomepageDemoTurnstileAdapter:
    turnstileMocks.createHomepageDemoTurnstileAdapter,
}));

const DRAFT = {
  title: "Sweet Corner Bakery: Homepage update",
  summary: null,
  clientName: "Sweet Corner Bakery",
  contactName: null,
  clientEmail: null,
  clientPhone: null,
  clientNotes: null,
  amountText: "around $900",
  amountValue: 900,
  currencyCode: "USD",
  deadlineText: "Friday",
  deadlineDate: null,
  priority: "High",
  subtasks: [
    { task: "Fix the contact form", priority: null, deadlineText: null, deadlineDate: null, amountText: null, amountValue: null, currencyCode: null, order: 3 },
    { task: "Add the holiday menu", priority: null, deadlineText: null, deadlineDate: null, amountText: null, amountValue: null, currencyCode: null, order: 1 },
    { task: "Replace the hero photo", priority: null, deadlineText: null, deadlineDate: null, amountText: null, amountValue: null, currencyCode: null, order: 2 },
  ],
} as const;

function jsonResponse(body: unknown, status = 200) {
  const text = JSON.stringify(body);
  const bytes = Uint8Array.from(text, (char) => char.charCodeAt(0));
  let delivered = false;

  return {
    redirected: false,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type" ? "application/json" : null,
    },
    body: {
      getReader: () => ({
        read: async () => {
          if (delivered) {
            return { done: true, value: undefined };
          }

          delivered = true;
          return { done: false, value: bytes };
        },
        releaseLock: () => {},
        cancel: async () => {},
      }),
    },
  } as unknown as Response;
}

function createDeferredResponse(): Readonly<{
  promise: Promise<Response>;
  resolve: (response: Response) => void;
}> {
  let resolveResponse: (response: Response) => void = () => {};
  const promise = new Promise<Response>((resolve) => {
    resolveResponse = resolve;
  });

  return { promise, resolve: resolveResponse };
}

type Route = (init: RequestInit | undefined) => Response | Promise<Response>;

let routes: Record<string, Route>;
let fetchMock: ReturnType<typeof vi.fn>;
let assignMock: ReturnType<typeof vi.fn>;
const originalLocation = window.location;

beforeEach(() => {
  analyticsMocks.trackLiveDemoExampleClick.mockClear();
  analyticsMocks.trackLiveDemoSubmit.mockClear();
  analyticsMocks.trackLiveDemoSuccess.mockClear();
  turnstileMocks.adapter.execute.mockClear();
  turnstileMocks.adapter.reset.mockClear();
  turnstileMocks.adapter.dispose.mockClear();
  turnstileMocks.createHomepageDemoTurnstileAdapter.mockClear();

  assignMock = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, origin: ORIGIN, assign: assignMock, hash: "" },
  });

  turnstileMocks.adapter.execute.mockResolvedValue(CHALLENGE_TOKEN);
  turnstileMocks.createHomepageDemoTurnstileAdapter.mockResolvedValue(
    turnstileMocks.adapter
  );

  routes = {
    "/api/homepage-demo/bootstrap": () =>
      jsonResponse({
        code: "bootstrap_ready",
        publicToken: VALID_PUBLIC_TOKEN,
        idempotencyToken: VALID_IDEMPOTENCY_TOKEN,
      }),
    "/api/homepage-demo/extract": () => jsonResponse({ code: "review_ready" }),
    "/api/homepage-demo/review": () =>
      jsonResponse({ code: "review_ready", draft: DRAFT }),
    "/api/homepage-demo/claim/prepare": () =>
      jsonResponse({ code: "claim_prepared", authenticated: false }),
    "/api/analytics/event": () => jsonResponse({ ok: true }),
  };

  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes[url];

    if (route === undefined) {
      throw new Error(`Unexpected fetch to ${url}`);
    }

    return await route(init);
  });

  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

function getFetchCalls(path: string) {
  return fetchMock.mock.calls.filter(([input]) =>
    (typeof input === "string" ? input : (input as URL).toString()) === path
  );
}

function getRequestBody(path: string, index = 0): RequestInit["body"] {
  const call = getFetchCalls(path)[index];
  expect(call).toBeDefined();
  return (call![1] as RequestInit).body;
}

function renderDemo(props: { imageUploadEnabled?: boolean } = {}) {
  const user = userEvent.setup({ applyAccept: false });
  const view = render(
    <HomepageLiveDemoClient turnstileSiteKey="site-key" {...props} />
  );

  return { user, ...view };
}

async function runDemo(props: { imageUploadEnabled?: boolean } = {}) {
  const rendered = renderDemo(props);
  await rendered.user.click(screen.getByRole("button", { name: "Preview my project" }));
  return rendered;
}

function pngFile(name = "brief.png", size = 64): File {
  return new File([new Uint8Array(size)], name, { type: "image/png" });
}

describe("HomepageLiveDemoClient: text run", () => {
  it("starts from the first sample and switches samples with pressed-state buttons", async () => {
    const { user } = renderDemo();
    const textarea = screen.getByLabelText("1. Client message");
    const samples = within(screen.getByRole("group", { name: "Sample messages" })).getAllByRole("button");

    expect(samples.map((sample) => sample.textContent)).toEqual([
      "Bakery website",
      "Logo revisions",
      "Instagram posts",
    ]);
    expect(textarea).toHaveValue(HOMEPAGE_LIVE_DEMO_SAMPLES[0].text);
    expect(samples[0]).toHaveAttribute("aria-pressed", "true");

    await user.click(samples[2]);
    expect(textarea).toHaveValue(HOMEPAGE_LIVE_DEMO_SAMPLES[2].text);
    expect(samples[2]).toHaveAttribute("aria-pressed", "true");
    expect(samples[0]).toHaveAttribute("aria-pressed", "false");
    expect(analyticsMocks.trackLiveDemoExampleClick).toHaveBeenCalledTimes(1);
  });

  it("runs the real pipeline once and shows the draft inline", async () => {
    await runDemo();

    expect(await screen.findByText(DRAFT.title)).toBeInTheDocument();
    expect(screen.getByText("Due Friday")).toBeInTheDocument();
    expect(screen.getByText("Budget $900")).toBeInTheDocument();
    expect(screen.getByText("High priority")).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Tasks" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(["Add the holiday menu", "Replace the hero photo", "Fix the contact form"]);

    expect(analyticsMocks.trackLiveDemoSubmit).toHaveBeenCalledTimes(1);
    expect(analyticsMocks.trackLiveDemoSuccess).toHaveBeenCalledTimes(1);
    expect(turnstileMocks.adapter.execute).toHaveBeenCalledTimes(1);
    expect(getFetchCalls("/api/homepage-demo/bootstrap")).toHaveLength(1);
    expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(1);

    expect(getFetchCalls("/api/homepage-demo/extract")[0]?.[1]).toMatchObject({
      headers: { "X-Demo-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    const extractBody = JSON.parse(String(getRequestBody("/api/homepage-demo/extract")));
    expect(extractBody).toEqual({
      text: HOMEPAGE_LIVE_DEMO_SAMPLES[0].text,
      challengeToken: CHALLENGE_TOKEN,
      publicToken: VALID_PUBLIC_TOKEN,
      idempotencyToken: VALID_IDEMPOTENCY_TOKEN,
    });
    expect(JSON.parse(String(getRequestBody("/api/homepage-demo/review")))).toEqual({
      publicToken: VALID_PUBLIC_TOKEN,
    });
  });

  it("never renders the public token into the page", async () => {
    const { container } = await runDemo();

    await screen.findByText(DRAFT.title);
    expect(container.innerHTML).not.toContain(VALID_PUBLIC_TOKEN);
    expect(container.querySelector(`a[href*="${VALID_PUBLIC_TOKEN}"]`)).toBeNull();
  });

  it("keeps the public token in the URL fragment when opening the full review", async () => {
    const { user } = await runDemo();

    await user.click(await screen.findByRole("button", { name: "Review and edit" }));

    expect(assignMock).toHaveBeenCalledTimes(1);
    const url = new URL(String(assignMock.mock.calls[0][0]));
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe("/homepage-demo/review");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#${VALID_PUBLIC_TOKEN}`);
    expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(1);
  });

  it("continues into the claim flow from Create free workspace", async () => {
    const { user } = await runDemo();

    await user.click(await screen.findByRole("button", { name: "Create free workspace" }));

    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(1));
    expect(getFetchCalls("/api/homepage-demo/claim/prepare")).toHaveLength(1);
    expect(JSON.parse(String(getRequestBody("/api/homepage-demo/claim/prepare")))).toEqual({
      publicToken: VALID_PUBLIC_TOKEN,
    });
    const destination = String(assignMock.mock.calls[0][0]);
    expect(destination.startsWith("/")).toBe(true);
    expect(destination).not.toContain(VALID_PUBLIC_TOKEN);
  });

  it("locks the form after success so a second trial cannot start from this page", async () => {
    await runDemo();
    await screen.findByText(DRAFT.title);

    expect(screen.getByLabelText("1. Client message")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Preview my project" })).toBeDisabled();
    for (const sample of within(screen.getByRole("group", { name: "Sample messages" })).getAllByRole("button")) {
      expect(sample).toBeDisabled();
    }
  });

  it("does not start a second extraction on double submit", async () => {
    const deferred = createDeferredResponse();
    routes["/api/homepage-demo/extract"] = () => deferred.promise;
    const { user } = renderDemo();
    const submit = screen.getByRole("button", { name: "Preview my project" });

    await user.click(submit);
    await waitFor(() => expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Creating preview..." })).toBeDisabled();

    screen.getByRole("button", { name: "Creating preview..." }).closest("form")!.requestSubmit();
    deferred.resolve(jsonResponse({ code: "review_ready" }));

    await screen.findByText(DRAFT.title);
    expect(getFetchCalls("/api/homepage-demo/bootstrap")).toHaveLength(1);
    expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(1);
    expect(turnstileMocks.adapter.execute).toHaveBeenCalledTimes(1);
  });

  it("shows an error and does not navigate when extraction fails", async () => {
    routes["/api/homepage-demo/extract"] = () =>
      jsonResponse({ code: "processing_failed" }, 500);

    await runDemo();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The demo is temporarily unavailable"
    );
    expect(getFetchCalls("/api/homepage-demo/review")).toHaveLength(0);
    expect(assignMock).not.toHaveBeenCalled();
    expect(analyticsMocks.trackLiveDemoSuccess).not.toHaveBeenCalled();
  });

  it("fails safely before extraction when the bootstrap token is malformed", async () => {
    routes["/api/homepage-demo/bootstrap"] = () =>
      jsonResponse({
        code: "bootstrap_ready",
        publicToken: "not-a-token",
        idempotencyToken: VALID_IDEMPOTENCY_TOKEN,
      });

    await runDemo();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(0);
    expect(turnstileMocks.adapter.execute).not.toHaveBeenCalled();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it.each(["trial_already_used", "rate_limited", "demo_busy"] as const)(
    "shows the demo limit with a signup link on %s",
    async (code) => {
      routes["/api/homepage-demo/extract"] = () => jsonResponse({ code }, 429);

      await runDemo();

      const message = code === "demo_busy"
        ? "The demo is busy right now. Create a free account to continue"
        : "You've used the free demo. Create a free account to get 30 AI actions.";
      await screen.findByText(message);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(within(screen.getByRole("status")).getByRole("link", { name: "Create free workspace" })).toHaveAttribute(
        "href",
        "/signup"
      );
    }
  );

  it.each(["trial_already_used", "demo_busy"] as const)(
    "sends a signed-in visitor to the workspace instead of signup on %s",
    async (code) => {
      document.cookie = "sb-fixture-auth-token.0=present; path=/";
      try {
        routes["/api/homepage-demo/extract"] = () => jsonResponse({ code }, 429);

        await runDemo();

        await screen.findByText(code === "demo_busy"
          ? "The demo is busy right now. Continue in your workspace."
          : "You've used the free demo. Continue in your workspace.");
        const status = screen.getByRole("status");
        expect(within(status).getByRole("link", { name: "Go to your workspace" })).toHaveAttribute("href", "/dashboard");
        expect(within(status).queryByRole("link", { name: "Create free workspace" })).toBeNull();
        expect(screen.queryByText(/Create a free account/)).toBeNull();
      } finally {
        document.cookie = "sb-fixture-auth-token.0=; path=/; max-age=0";
      }
    }
  );

  it("shows a task deadline for review alongside the priority", async () => {
    routes["/api/homepage-demo/review"] = () => jsonResponse({
      code: "review_ready",
      draft: { ...DRAFT, deadlineText: null, subtasks: [
        { ...DRAFT.subtasks[0], deadlineText: "by next Wednesday", deadlineDate: "2026-12-16" },
      ] },
    });
    await runDemo();
    expect(await screen.findByText("Task due Wed, Dec 16 · please check")).toBeInTheDocument();
    expect(screen.getByText("High priority")).toBeInTheDocument();
  });

  it("waits for a draft that is still being prepared", async () => {
    let reviewCalls = 0;
    routes["/api/homepage-demo/review"] = () => {
      reviewCalls += 1;
      return reviewCalls === 1
        ? jsonResponse({ code: "review_not_ready" }, 202)
        : jsonResponse({ code: "review_ready", draft: DRAFT });
    };

    await runDemo();

    expect(await screen.findByText(DRAFT.title, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(reviewCalls).toBe(2);
    expect(getFetchCalls("/api/homepage-demo/extract")).toHaveLength(1);
  });

  it("falls back to an Open your preview button when the draft cannot be loaded", async () => {
    routes["/api/homepage-demo/review"] = () =>
      jsonResponse({ code: "temporarily_unavailable" }, 503);
    const { user } = await runDemo();

    await user.click(await screen.findByRole("button", { name: "Open your preview" }));

    const url = new URL(String(assignMock.mock.calls[0][0]));
    expect(url.pathname).toBe("/homepage-demo/review");
    expect(url.hash).toBe(`#${VALID_PUBLIC_TOKEN}`);
  });
});

describe("HomepageLiveDemoClient: screenshot input", () => {
  it("shows no screenshot input unless the image demo is enabled", () => {
    renderDemo();

    expect(screen.queryByLabelText("Upload screenshot")).toBeNull();
    expect(screen.queryByText(/drop a/i)).toBeNull();
  });

  it("sends an attached screenshot as multipart, through the same challenge and tokens", async () => {
    const { user } = renderDemo({ imageUploadEnabled: true });
    const file = pngFile();

    await user.upload(screen.getByLabelText("Upload screenshot"), file);
    expect(screen.getByText("brief.png")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove brief.png" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Preview my project" }));
    await screen.findByText(DRAFT.title);

    const body = getRequestBody("/api/homepage-demo/extract");
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect([...form.keys()].sort()).toEqual([
      "challengeToken",
      "idempotencyToken",
      "image",
      "publicToken",
    ]);
    expect(form.get("challengeToken")).toBe(CHALLENGE_TOKEN);
    expect(form.get("publicToken")).toBe(VALID_PUBLIC_TOKEN);
    expect(form.get("idempotencyToken")).toBe(VALID_IDEMPOTENCY_TOKEN);
    expect((form.get("image") as File).name).toBe("brief.png");
    expect(form.get("text")).toBeNull();
    const init = getFetchCalls("/api/homepage-demo/extract")[0]![1] as RequestInit;
    expect(init.headers).toEqual({
      "X-Demo-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
    expect(turnstileMocks.adapter.execute).toHaveBeenCalledTimes(1);
  });

  it("offers review and prepares the same claim after a screenshot run", async () => {
    const { user } = renderDemo({ imageUploadEnabled: true });

    await user.upload(screen.getByLabelText("Upload screenshot"), pngFile());
    await user.click(screen.getByRole("button", { name: "Preview my project" }));
    await screen.findByText(DRAFT.title);

    expect(screen.getByRole("button", { name: "Review and edit" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Create free workspace" }));
    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(1));
    expect(getFetchCalls("/api/homepage-demo/claim/prepare")).toHaveLength(1);
    expect(JSON.parse(String(getRequestBody("/api/homepage-demo/claim/prepare")))).toEqual({
      publicToken: VALID_PUBLIC_TOKEN,
    });
    expect(String(assignMock.mock.calls[0][0])).not.toContain(VALID_PUBLIC_TOKEN);
  });

  it("rejects unsupported file types before any request", async () => {
    const { user } = renderDemo({ imageUploadEnabled: true });

    await user.upload(
      screen.getByLabelText("Upload screenshot"),
      new File(["%PDF-1.7"], "brief.pdf", { type: "application/pdf" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't read that image");
    expect(screen.queryByText("brief.pdf")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects screenshots over 4 MB before any request", async () => {
    const { user } = renderDemo({ imageUploadEnabled: true });

    await user.upload(
      screen.getByLabelText("Upload screenshot"),
      pngFile("huge.png", 4 * 1024 * 1024 + 1)
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("That screenshot is too large");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes an attached screenshot and falls back to the text", async () => {
    const { user } = renderDemo({ imageUploadEnabled: true });

    await user.upload(screen.getByLabelText("Upload screenshot"), pngFile());
    await user.click(screen.getByRole("button", { name: "Remove brief.png" }));
    expect(screen.queryByText("brief.png")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Preview my project" }));
    await screen.findByText(DRAFT.title);
    expect(typeof getRequestBody("/api/homepage-demo/extract")).toBe("string");
  });
});
