// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { verifyHomepageDemoChallenge } from "@/lib/homepage-demo/challenge-verification.server";
import HomepageLiveDemoClient from "./HomepageLiveDemoClient";

vi.mock("@/lib/analytics/events", () => ({
  trackLiveDemoSubmit: vi.fn(),
  trackLiveDemoSuccess: vi.fn(),
}));

const preview = "demo-preview.example.com";
type Widget = NonNullable<typeof window.turnstile>;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Use the same Uint8Array realm as the browser's bounded response reader.
function json(body: object, { status = 200 } = {}) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.from(new TextEncoder().encode(JSON.stringify(body))));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { "Content-Type": "application/json" } });
}

function setup(host: string, environment = "preview", width = 480) {
  vi.stubEnv("VERCEL_ENV", environment);
  vi.stubEnv("HOMEPAGE_DEMO_TURNSTILE_ALLOWED_HOSTNAMES", host);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.stubEnv("HOMEPAGE_DEMO_TURNSTILE_SECRET_KEY", "fixture");
  const renderWidget = vi.fn<Widget["render"]>((container) => {
    expect(container.isConnected).toBe(true);
    const frame = document.createElement("iframe");
    frame.title = "Turnstile";
    container.replaceChildren(frame);
    return "widget-1";
  });
  const execute = vi.fn<Widget["execute"]>();
  const widget: Widget = { render: renderWidget, execute, reset: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("turnstile", widget);
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("Expected POST");
    if (url === "/api/homepage-demo/bootstrap") {
      return json({ code: "bootstrap_ready", publicToken: "a".repeat(43), idempotencyToken: "b".repeat(43) });
    }
    if (url === "/api/homepage-demo/extract") {
      return json({ code: "demo_busy" }, { status: 503 });
    }
    if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const options = renderWidget.mock.calls[0][1];
      return json({
        success: true, challenge_ts: new Date().toISOString(), hostname: host,
        action: options.action, cdata: "cData" in options ? options.cData : "",
      });
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", request);
  render(<HomepageLiveDemoClient turnstileSiteKey="public-fixture" imageUploadEnabled />);
  return { user: userEvent.setup(), renderWidget, execute, request };
}

it.each([[preview, "preview"], ["text2task.com", "production"]])(
  "renders and executes the real adapter on %s with the exact Siteverify contract",
  async (host, environment) => {
    const { user, renderWidget, execute, request } = setup(host, environment);
    await user.click(screen.getByRole("button", { name: "Preview my project" }));
    expect(await screen.findByTitle("Turnstile")).toBeVisible();
    expect(renderWidget).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledExactlyOnceWith("widget-1");
    expect(request).toHaveBeenCalledTimes(1);
    const options = renderWidget.mock.calls[0][1];
    expect(options).toMatchObject({
      sitekey: "public-fixture", appearance: "always", size: "flexible", execution: "execute",
      action: "homepage_demo_extract", "response-field": false,
    });
    expect(options).not.toHaveProperty("cData");
    options.callback("fixture-challenge");
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    const [url, init] = request.mock.calls[1];
    expect(url).toBe("/api/homepage-demo/extract");
    const body = JSON.parse(String(init?.body));
    expect(body.challengeToken).toBe("fixture-challenge");
    await expect(verifyHomepageDemoChallenge({ token: body.challengeToken, remoteIp: "1.1.1.1" }))
      .resolves.toEqual({ verified: true });
  }
);

it("surfaces a rejected domain, ignores stale callbacks and uses a fresh widget on retry", async () => {
  const { user, renderWidget, request } = setup(preview);
  const submit = () => user.click(screen.getByRole("button", { name: "Preview my project" }));
  await submit();
  await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
  const first = renderWidget.mock.calls[0][1];
  first["error-callback"]("110200");
  expect(await screen.findByRole("alert")).toHaveTextContent("110200");
  await submit();
  await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(2));
  first.callback("stale");
  first["error-callback"]("600010");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  renderWidget.mock.calls[1][1].callback("new-token");
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(request.mock.calls[1][1]?.body)).challengeToken).toBe("new-token");
});

it("keeps the interactive challenge in view for a pasted screenshot on a narrow phone", async () => {
  const { user, renderWidget, request } = setup(preview, "preview", 244);
  const input = screen.getByRole("textbox");
  await user.clear(input);
  fireEvent.paste(input, {
    clipboardData: { files: [new File(["png"], "image.png", { type: "image/png" })] },
  });
  await user.click(screen.getByRole("button", { name: "Preview my project" }));
  expect(await screen.findByTitle("Turnstile")).toBeVisible();
  const [mount, options] = renderWidget.mock.calls[0];
  expect(options).toMatchObject({ appearance: "always", size: "compact", execution: "execute" });
  const scroll = vi.fn();
  mount.scrollIntoView = scroll;
  options["before-interactive-callback"]();
  expect(scroll).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledTimes(1);
  options.callback("fixture-challenge");
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const body = request.mock.calls[1][1]?.body;
  if (!(body instanceof FormData)) throw new Error("Expected a multipart screenshot");
  expect(body.get("image")).toBeInstanceOf(File);
  expect(body.get("challengeToken")).toBe("fixture-challenge");
  options["before-interactive-callback"]();
  expect(scroll).toHaveBeenCalledOnce();
});

it.each([
  [600010, "Cloudflare error 600010"],
  ["300030", "Cloudflare error 300030"],
  ["12345", null],
  ["1234567", null],
  ["110200 secret-token", null],
  [{ code: "secret-token" }, null],
  [undefined, null],
] as const)("only shows safe numeric widget errors (%j)", async (value, expected) => {
  const { user, renderWidget, request } = setup(preview);
  await user.click(screen.getByRole("button", { name: "Preview my project" }));
  await screen.findByTitle("Turnstile");
  renderWidget.mock.calls[0][1]["error-callback"](value);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Challenge verification failed");
  if (expected) expect(alert).toHaveTextContent(expected);
  else expect(alert).not.toHaveTextContent("Cloudflare error");
  expect(document.body).not.toHaveTextContent("secret-token");
  expect(request).toHaveBeenCalledTimes(1);
});

it("preserves a widget error raised during render without executing", async () => {
  const { user, renderWidget, execute, request } = setup(preview);
  renderWidget.mockImplementationOnce((_, options) => {
    options["error-callback"]("200500");
    return "failed-widget";
  });
  await user.click(screen.getByRole("button", { name: "Preview my project" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cloudflare error 200500");
  expect(execute).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps an error delivered between render and execution", async () => {
  const { user, renderWidget, execute, request } = setup(preview);
  renderWidget.mockImplementationOnce((_, options) => {
    queueMicrotask(() => options["error-callback"]("110110"));
    return "failed-widget";
  });
  await user.click(screen.getByRole("button", { name: "Preview my project" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cloudflare error 110110");
  expect(execute).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps the new widget's error if rendering fails on retry", async () => {
  const { user, renderWidget, execute, request } = setup(preview);
  const submit = () => user.click(screen.getByRole("button", { name: "Preview my project" }));
  await submit();
  await screen.findByTitle("Turnstile");
  renderWidget.mock.calls[0][1]["error-callback"]("600010");
  expect(await screen.findByRole("alert")).toHaveTextContent("600010");
  renderWidget.mockImplementationOnce((_, options) => {
    options["error-callback"]("200500");
    return "failed-retry";
  });
  await submit();
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Cloudflare error 200500");
  expect(alert).not.toHaveTextContent("600010");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(1);
});
