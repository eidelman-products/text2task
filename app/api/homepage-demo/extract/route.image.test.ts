import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { HomepageDemoExtractionError } from "@/lib/homepage-demo/errors";

/*
  C2b v2 -- screenshot input on the existing extract route. The multipart
  reader (public-image-extract-request.server) is real; orchestration,
  identity and analytics are mocked as in route.test.ts. These tests prove
  the image path is off by default, is dispatched to the image orchestrator
  only after the same origin and identity checks, rejects malformed uploads
  before any orchestration, and maps every admission outcome exactly as the
  text path does.
*/

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server"
  );

  return {
    ...actual,
    after: (callback: () => void | Promise<void>) => {
      void callback();
    },
  };
});

const config = vi.hoisted(() => ({ enabled: true, imageEnabled: false }));
const validateOriginMock = vi.fn();
const resolveIdentityMock = vi.fn();
const textOrchestrateMock = vi.fn();
const imageOrchestrateMock = vi.fn();
const logAnalyticsEventSafeMock = vi.fn();

vi.mock("@/lib/homepage-demo/config.server", () => ({
  HOMEPAGE_DEMO_CONFIG: config,
}));

vi.mock("@/lib/analytics/internal-events.server", () => ({
  logAnalyticsEventSafe: (...args: unknown[]) =>
    logAnalyticsEventSafeMock(...args),
}));

vi.mock("@/lib/homepage-demo/public-extract-request.server", () => ({
  assertHomepageDemoPublicExtractEnabled: () => undefined,
  validateHomepageDemoPublicRequestOrigin: (...args: unknown[]) =>
    validateOriginMock(...args),
  readHomepageDemoPublicExtractRequestJson: async () => ({ text: "hello" }),
  parseHomepageDemoPublicExtractRequest: () => ({
    text: "hello",
    challengeToken: "challenge-token",
    publicToken: "public-token",
    idempotencyToken: "idempotency-token",
  }),
}));

vi.mock("@/lib/homepage-demo/identity.server", () => ({
  getHomepageDemoSessionCookiePolicy: () => ({
    name: "t2t_homepage_demo_session_dev",
  }),
  getHomepageDemoDeviceCookiePolicy: () => ({
    name: "t2t_homepage_demo_device_dev",
  }),
}));

vi.mock("@/lib/homepage-demo/public-extract-identity.server", () => ({
  resolveHomepageDemoPublicExtractIdentity: (...args: unknown[]) =>
    resolveIdentityMock(...args),
}));

vi.mock("@/lib/homepage-demo/orchestration.server", () => ({
  orchestrateHomepageDemoTextTrial: (...args: unknown[]) =>
    textOrchestrateMock(...args),
  orchestrateHomepageDemoImageTrial: (...args: unknown[]) =>
    imageOrchestrateMock(...args),
}));

const { POST } = await import("./route");

const IMAGE_BYTES = Uint8Array.from({ length: 96 }, (_, index) => index);

const IDENTITY = {
  publicTokenHash: "a".repeat(64),
  sessionTokenHash: "b".repeat(64),
  deviceTokenHash: "c".repeat(64),
  ipIdentityDigest: "d".repeat(64),
  idempotencyKeyHash: "e".repeat(64),
};

function imageForm(
  overrides: Partial<Record<"image" | "challengeToken" | "publicToken" | "idempotencyToken", string | Blob | null>> = {},
  extra: Record<string, string> = {}
): FormData {
  const form = new FormData();
  const fields = {
    image: new Blob([IMAGE_BYTES], { type: "image/png" }),
    challengeToken: "challenge-token",
    publicToken: "public-token",
    idempotencyToken: "idempotency-token",
    ...overrides,
  };

  for (const [name, value] of Object.entries(fields)) {
    if (value === null) continue;
    if (value instanceof Blob) {
      form.append(name, value, "screenshot.png");
    } else {
      form.append(name, value);
    }
  }

  for (const [name, value] of Object.entries(extra)) {
    form.append(name, value);
  }

  return form;
}

function buildImageRequest(form: FormData = imageForm(), headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/homepage-demo/extract", {
    method: "POST",
    body: form,
    headers,
  });
}

async function flushScheduledAnalytics() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  config.enabled = true;
  config.imageEnabled = true;
  validateOriginMock.mockReset().mockReturnValue(undefined);
  resolveIdentityMock.mockReset().mockReturnValue({
    remoteIp: "127.0.0.1",
    identity: IDENTITY,
  });
  textOrchestrateMock.mockReset();
  imageOrchestrateMock.mockReset();
  logAnalyticsEventSafeMock.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/homepage-demo/extract (screenshot) - switches", () => {
  it("is off unless the image flag is on, without reading the upload", async () => {
    config.imageEnabled = false;

    const response = await POST(buildImageRequest());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "not_found" });
    expect(resolveIdentityMock).not.toHaveBeenCalled();
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
    expect(textOrchestrateMock).not.toHaveBeenCalled();
  });

  it("is off when the whole demo is off", async () => {
    config.enabled = false;

    const response = await POST(buildImageRequest());

    expect(response.status).toBe(404);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });

  it("keeps the text path working while the image flag is off", async () => {
    config.imageEnabled = false;
    textOrchestrateMock.mockResolvedValueOnce({
      outcome: "review_ready",
      source: "admission",
      attemptId: "attempt-1",
      trialId: "trial-1",
      idempotent: true,
    });

    const response = await POST(
      new NextRequest("http://localhost/api/homepage-demo/extract", {
        method: "POST",
        body: JSON.stringify({ text: "hello" }),
        headers: { "content-type": "application/json" },
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: "review_ready" });
    expect(textOrchestrateMock).toHaveBeenCalledTimes(1);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/homepage-demo/extract (screenshot) - shared checks", () => {
  it("sends the uploaded bytes, the challenge token and the resolved identity to the image orchestrator", async () => {
    imageOrchestrateMock.mockResolvedValueOnce({
      outcome: "review_ready",
      source: "completion",
      attemptId: "attempt-1",
      trialId: "trial-1",
      draftId: "draft-1",
      idempotent: false,
    });

    const response = await POST(buildImageRequest());
    await flushScheduledAnalytics();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: "review_ready" });
    expect(validateOriginMock).toHaveBeenCalledTimes(1);
    expect(resolveIdentityMock).toHaveBeenCalledWith(
      expect.objectContaining({
        publicToken: "public-token",
        idempotencyToken: "idempotency-token",
      })
    );
    expect(imageOrchestrateMock).toHaveBeenCalledTimes(1);
    const input = imageOrchestrateMock.mock.calls[0]![0] as {
      image: Uint8Array;
      challengeToken: string;
      identity: unknown;
      remoteIp: string;
    };
    expect(Buffer.from(input.image)).toEqual(Buffer.from(IMAGE_BYTES));
    expect(input.challengeToken).toBe("challenge-token");
    expect(input.identity).toEqual(IDENTITY);
    expect(input.remoteIp).toBe("127.0.0.1");
    expect(textOrchestrateMock).not.toHaveBeenCalled();

    for (const call of logAnalyticsEventSafeMock.mock.calls) {
      const event = call[0] as { metadata: Record<string, unknown> };
      expect(event.metadata.mode).toBe("image");
    }
  });

  it("rejects a cross-origin upload before reading it", async () => {
    const { HomepageDemoPublicRequestError } = await import("@/lib/homepage-demo/errors");
    validateOriginMock.mockImplementation(() => {
      throw new HomepageDemoPublicRequestError("invalid_request_origin");
    });

    const response = await POST(buildImageRequest());

    expect(response.status).toBe(403);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no challenge token", imageForm({ challengeToken: null })],
    ["no image", imageForm({ image: null })],
    ["the image sent as text", imageForm({ image: "iVBORw0KGgo=" })],
    ["an extra field", imageForm({}, { text: "also some text" })],
    ["a repeated field", imageForm({}, { publicToken: "second-public-token" })],
  ])("rejects an upload with %s before orchestration", async (_label, form) => {
    const response = await POST(buildImageRequest(form));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "invalid_request_body" });
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
    expect(resolveIdentityMock).not.toHaveBeenCalled();
  });

  it("rejects a declared body over the cap before reading it", async () => {
    const response = await POST(
      buildImageRequest(imageForm(), { "content-length": String(5 * 1024 * 1024) })
    );

    expect(response.status).toBe(413);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });

  it("rejects an image over 4 MiB even without a content-length header", async () => {
    const response = await POST(
      buildImageRequest(imageForm({ image: new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]) }))
    );

    expect(response.status).toBe(413);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });

  it("rejects compressed request bodies", async () => {
    const response = await POST(
      buildImageRequest(imageForm(), { "content-encoding": "gzip" })
    );

    expect(response.status).toBe(415);
    expect(imageOrchestrateMock).not.toHaveBeenCalled();
  });

  it("maps an unreadable image to invalid_image_input", async () => {
    imageOrchestrateMock.mockRejectedValueOnce(
      new HomepageDemoExtractionError("invalid_image_input")
    );

    const response = await POST(buildImageRequest());

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "invalid_image_input" });
  });
});

describe("POST /api/homepage-demo/extract (screenshot) - admission outcomes", () => {
  it.each([
    [{ outcome: "challenge_failed", blocked: false }, 403, "challenge_failed"],
    [{ outcome: "challenge_failed", blocked: true }, 429, "rate_limited"],
    [{ outcome: "not_admitted", admission: { decision: "trial_already_used" } }, 409, "trial_already_used"],
    [{ outcome: "not_admitted", admission: { decision: "rate_limited" } }, 429, "rate_limited"],
    [{ outcome: "not_admitted", admission: { decision: "budget_unavailable" } }, 503, "temporarily_unavailable"],
    [{ outcome: "not_admitted", admission: { decision: "capacity_unavailable" } }, 503, "temporarily_unavailable"],
    [{ outcome: "not_admitted", admission: { decision: "workload_disabled" } }, 404, "not_found"],
  ])("maps %j to %i %s, like the text path", async (result, status, code) => {
    imageOrchestrateMock.mockResolvedValueOnce(result);

    const response = await POST(buildImageRequest());

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code });
  });
});
