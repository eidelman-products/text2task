import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  C2b v2 -- the real orchestrator, with its repositories, Turnstile check and
  AI adapter mocked. Proves a screenshot trial goes through the same gates as
  a text trial, in the same order, and that no AI call happens unless the
  challenge passed and admission (one trial, rate limits, budget) admitted it.
*/

const mocks = vi.hoisted(() => ({
  verifyHomepageDemoChallenge: vi.fn(),
  recordDemoUsage: vi.fn(),
  recordHomepageDemoChallengeFailure: vi.fn(),
  admitHomepageDemoTrial: vi.fn(),
  startHomepageDemoProcessing: vi.fn(),
  completeHomepageDemoProcessing: vi.fn(),
  failHomepageDemoProcessing: vi.fn(),
  extractHomepageDemoImage: vi.fn(),
  extractHomepageDemoText: vi.fn(),
}));

vi.mock("@/lib/homepage-demo/challenge-verification.server", () => ({
  verifyHomepageDemoChallenge: mocks.verifyHomepageDemoChallenge,
}));

vi.mock("@/lib/homepage-demo/admission-repository.server", () => ({
  admitHomepageDemoTrial: mocks.admitHomepageDemoTrial,
  recordHomepageDemoChallengeFailure: mocks.recordHomepageDemoChallengeFailure,
}));

vi.mock("@/lib/homepage-demo/processing-repository.server", () => ({
  startHomepageDemoProcessing: mocks.startHomepageDemoProcessing,
  recordDemoUsage: mocks.recordDemoUsage,
  completeHomepageDemoProcessing: mocks.completeHomepageDemoProcessing,
  failHomepageDemoProcessing: mocks.failHomepageDemoProcessing,
}));

vi.mock("@/lib/homepage-demo/extraction-adapter.server", () => ({
  extractHomepageDemoImage: mocks.extractHomepageDemoImage,
  extractHomepageDemoText: mocks.extractHomepageDemoText,
}));

const { orchestrateHomepageDemoImageTrial } = await import(
  "@/lib/homepage-demo/orchestration.server"
);
const { HomepageDemoExtractionError } = await import("@/lib/homepage-demo/errors");

const IDENTITY = {
  publicTokenHash: "a".repeat(64),
  sessionTokenHash: "b".repeat(64),
  deviceTokenHash: "c".repeat(64),
  ipIdentityDigest: "d".repeat(64),
  idempotencyKeyHash: "e".repeat(64),
};

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const length = Uint8Array.of(0, 0, (data.byteLength >>> 8) & 0xff, data.byteLength & 0xff);
  return concat(length, Uint8Array.from(type, (c) => c.charCodeAt(0)), data, new Uint8Array(4));
}

const PNG_WITH_METADATA = concat(
  Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  chunk("IHDR", Uint8Array.of(0, 0, 1, 0, 0, 0, 0, 200, 8, 2, 0, 0, 0)),
  chunk("tEXt", Uint8Array.from("Location\0Client office", (c) => c.charCodeAt(0))),
  chunk("IDAT", Uint8Array.of(0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1)),
  chunk("IEND", new Uint8Array())
);

const ARTIFACT = {
  normalizedResult: { title: "Homepage update", tasks: [] },
  schemaVersion: "homepage-demo-draft-v1",
  engineVersion: "image-extraction-v1",
};

function run(image: unknown = PNG_WITH_METADATA, challengeToken: unknown = "challenge-token") {
  return orchestrateHomepageDemoImageTrial({
    image,
    challengeToken,
    remoteIp: "127.0.0.1",
    identity: IDENTITY,
  });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.verifyHomepageDemoChallenge.mockResolvedValue({ verified: true });
  mocks.recordHomepageDemoChallengeFailure.mockResolvedValue({ blocked: false });
  mocks.admitHomepageDemoTrial.mockResolvedValue({
    decision: "admitted",
    attemptId: "attempt-1",
    trialId: "trial-1",
  });
  mocks.startHomepageDemoProcessing.mockResolvedValue(undefined);
  mocks.extractHomepageDemoImage.mockResolvedValue(ARTIFACT);
  mocks.completeHomepageDemoProcessing.mockResolvedValue({
    attemptId: "attempt-1",
    trialId: "trial-1",
    draftId: "draft-1",
    attemptStatus: "review_ready",
    trialStatus: "review_ready",
    draftStatus: "ready",
    providerCallStartedAt: new Date(0),
    providerCallCompletedAt: new Date(0),
    reviewReadyAt: new Date(0),
    idempotent: false,
  });
  mocks.failHomepageDemoProcessing.mockResolvedValue(undefined);
});

describe("orchestrateHomepageDemoImageTrial", () => {
  it("runs challenge, then admission as an image workload, then the AI call on sanitized bytes", async () => {
    const result = await run();

    expect(result).toMatchObject({ outcome: "review_ready", source: "completion", draftId: "draft-1" });
    expect(mocks.verifyHomepageDemoChallenge).toHaveBeenCalledWith({
      token: "challenge-token",
      remoteIp: "127.0.0.1",
    });
    expect(mocks.admitHomepageDemoTrial).toHaveBeenCalledWith(
      expect.objectContaining({ ...IDENTITY, inputType: "image" })
    );
    expect(mocks.extractHomepageDemoImage).toHaveBeenCalledTimes(1);
    expect(mocks.extractHomepageDemoText).not.toHaveBeenCalled();

    const image = mocks.extractHomepageDemoImage.mock.calls[0]![0] as {
      mimeType: string;
      width: number;
      height: number;
      bytes: Uint8Array;
    };
    expect(image).toMatchObject({ mimeType: "image/png", width: 256, height: 200 });
    expect(Buffer.from(image.bytes).includes(Buffer.from("Client office"))).toBe(false);

    const order = [
      mocks.verifyHomepageDemoChallenge,
      mocks.admitHomepageDemoTrial,
      mocks.startHomepageDemoProcessing,
      mocks.extractHomepageDemoImage,
      mocks.completeHomepageDemoProcessing,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a! - b!));
  });

  it("records a provider receipt even on invalid output", async () => {
    const usage = { model: "gpt-6.1-terra", input_tokens: 420, cached_input_tokens: 0, output_tokens: 8192 };
    mocks.extractHomepageDemoImage.mockImplementationOnce((_image, _zone, provider) => {
      provider.recordUsage(usage);
      throw new HomepageDemoExtractionError("text_extraction_invalid_result");
    });
    await expect(run()).rejects.toBeInstanceOf(HomepageDemoExtractionError);
    expect(mocks.recordDemoUsage).toHaveBeenCalledExactlyOnceWith("attempt-1", "image", usage);
    expect(mocks.failHomepageDemoProcessing).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid image before the challenge, admission or any AI call", async () => {
    await expect(run(new TextEncoder().encode("not an image, only text in a .png file"))).rejects.toBeInstanceOf(
      HomepageDemoExtractionError
    );

    expect(mocks.verifyHomepageDemoChallenge).not.toHaveBeenCalled();
    expect(mocks.admitHomepageDemoTrial).not.toHaveBeenCalled();
    expect(mocks.extractHomepageDemoImage).not.toHaveBeenCalled();
  });

  it("does not admit or call the AI when the challenge is missing or fails", async () => {
    mocks.verifyHomepageDemoChallenge.mockResolvedValue({ verified: false });

    await expect(run(PNG_WITH_METADATA, "")).resolves.toEqual({
      outcome: "challenge_failed",
      blocked: false,
    });

    expect(mocks.recordHomepageDemoChallengeFailure).toHaveBeenCalledWith({
      ipIdentityDigest: IDENTITY.ipIdentityDigest,
    });
    expect(mocks.admitHomepageDemoTrial).not.toHaveBeenCalled();
    expect(mocks.extractHomepageDemoImage).not.toHaveBeenCalled();
  });

  it.each(["trial_already_used", "rate_limited", "budget_unavailable", "capacity_unavailable", "workload_disabled"] as const)(
    "does not call the AI when admission answers %s",
    async (decision) => {
      mocks.admitHomepageDemoTrial.mockResolvedValue({ decision, attemptId: null, trialId: null });

      const result = await run();

      expect(result).toEqual({
        outcome: "not_admitted",
        admission: expect.objectContaining({ decision }),
      });
      expect(mocks.startHomepageDemoProcessing).not.toHaveBeenCalled();
      expect(mocks.extractHomepageDemoImage).not.toHaveBeenCalled();
    }
  );

  it("releases the admitted attempt with an image failure code when the AI call fails", async () => {
    mocks.extractHomepageDemoImage.mockRejectedValue(
      new HomepageDemoExtractionError("text_extraction_timeout")
    );

    await expect(run()).rejects.toBeInstanceOf(HomepageDemoExtractionError);

    expect(mocks.failHomepageDemoProcessing).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId: "attempt-1", failureCode: "image_extraction_timeout" })
    );
    expect(mocks.completeHomepageDemoProcessing).not.toHaveBeenCalled();
  });
});
