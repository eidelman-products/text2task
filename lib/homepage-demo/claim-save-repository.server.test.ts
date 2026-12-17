import { beforeEach, describe, expect, it, vi } from "vitest";
import { prepareProjectImportPersistenceInput } from "@/lib/projects/import-persistence.server";
import { createHomepageDemoPublicReviewPayload } from "./review-payload.server";
import { displayDeadline, draftDeadline } from "./draft-display";
import type { TextExtractedProjectMetadata } from "@/lib/extraction/schemas";
import { isHomepageDemoJsonObject } from "./json-validation";

const rpcMock = vi.fn();
const fromMock = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    from: (...args: unknown[]) => fromMock(...args),
  },
}));

const {
  HOMEPAGE_DEMO_CLAIM_IMPORT_PERSISTENCE_OPTIONS,
  claimHomepageDemoProject,
  loadHomepageDemoClaimSaveSource,
} = await import("./claim-save-repository.server");

const CLAIM_ID = "55555555-5555-4555-8555-555555555555";
const TRIAL_ID = "66666666-6666-4666-8666-666666666666";
const DRAFT_ID = "77777777-7777-4777-8777-777777777777";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CLAIM_TOKEN_HASH = "a".repeat(64);
const CONTINUATION_TOKEN_HASH = "d".repeat(64);
const PUBLIC_TOKEN_HASH = "b".repeat(64);
const SESSION_TOKEN_HASH = "c".repeat(64);
const REQUEST_HASH = "e".repeat(64);

function future(minutes: number): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

function past(minutes: number): string {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function buildClaim(overrides: Record<string, unknown> = {}) {
  return {
    id: CLAIM_ID,
    trial_id: TRIAL_ID,
    draft_id: DRAFT_ID,
    claim_token_hash: CLAIM_TOKEN_HASH,
    public_token_hash: PUBLIC_TOKEN_HASH,
    session_token_hash: SESSION_TOKEN_HASH,
    status: "pending",
    expires_at: future(10),
    auth_continuation_token_hash: null,
    auth_continuation_started_at: null,
    auth_continuation_expires_at: null,
    auth_continuation_consumed_at: null,
    ...overrides,
  };
}

function buildTrial(overrides: Record<string, unknown> = {}) {
  return {
    id: TRIAL_ID,
    public_token_hash: PUBLIC_TOKEN_HASH,
    session_token_hash: SESSION_TOKEN_HASH,
    input_type: "text",
    status: "review_ready",
    risk_state: "allowed",
    expires_at: future(10),
    claimed_by_user_id: null,
    claimed_at: null,
    ...overrides,
  };
}

function buildDraft(overrides: Record<string, unknown> = {}) {
  return {
    id: DRAFT_ID,
    trial_id: TRIAL_ID,
    status: "ready",
    schema_version: "homepage-demo-draft-v1",
    engine_version: "text-extraction-v1",
    normalized_result: {
      tasks: [
        {
          source: "text",
          client_name: "Acme",
          contact_name: "",
          client_phone: "",
          client_email: "",
          client_notes: "",
          task_title: "Prepare launch checklist",
          amount: "",
          deadline_text: "",
          priority: "medium",
          raw_input: "Please prepare the launch checklist.",
        },
      ],
    },
    edited_result: null,
    expires_at: future(10),
    claimed_by_user_id: null,
    claimed_at: null,
    ...overrides,
  };
}

function mockTables({
  claim,
  trial = buildTrial(),
  draft = buildDraft(),
}: {
  claim: Record<string, unknown> | null;
  trial?: Record<string, unknown> | null;
  draft?: Record<string, unknown> | null;
}) {
  fromMock.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => ({
        eq: () => ({
          limit: () =>
            Promise.resolve({
              data:
                table === "homepage_demo_drafts"
                  ? draft === null
                    ? []
                    : [draft]
                  : [],
              error: null,
            }),
        }),
        limit: () =>
          Promise.resolve({
            data:
              table === "homepage_demo_claims"
                ? claim === null
                  ? []
                  : [claim]
                : table === "homepage_demo_trials"
                  ? trial === null
                    ? []
                    : [trial]
                  : [],
            error: null,
          }),
      }),
    }),
  }));
}

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
});

describe("loadHomepageDemoClaimSaveSource - pending-auth continuation", () => {
  it.each([
    ["image", "image-extraction-v1", "image", "pending"],
    ["image", "text-extraction-v1", "image", "claim_unavailable"],
    ["image", "image-extraction-v1", "text", "claim_unavailable"],
    ["text", "text-extraction-v1", "image", "claim_unavailable"],
    ["other", "image-extraction-v1", "image", "claim_unavailable"],
  ])("binds %s to its engine %s and task source %s", async (input_type, engine_version, source, kind) => {
    const task = { ...buildDraft().normalized_result.tasks[0], source, task_title: "Edited" };
    mockTables({
      claim: buildClaim(),
      trial: buildTrial({ input_type }),
      draft: buildDraft({ engine_version, edited_result: { tasks: [task] } }),
    });
    const result = await loadHomepageDemoClaimSaveSource({ claimTokenHash: CLAIM_TOKEN_HASH });
    expect(result.kind).toBe(kind);
    if (kind === "pending") expect(result).toMatchObject({ projectGroup: {
      title: "Edited", tasks: [{ task_title: "Edited", source: "Homepage Demo" }],
    } });
  });

  it("loads the draft when only a valid continuation token remains after original expiries", async () => {
    mockTables({
      claim: buildClaim({
        expires_at: past(20),
        auth_continuation_token_hash: CONTINUATION_TOKEN_HASH,
        auth_continuation_started_at: past(25),
        auth_continuation_expires_at: future(30),
      }),
      trial: buildTrial({ expires_at: past(20) }),
      draft: buildDraft({ expires_at: past(20) }),
    });

    const source = await loadHomepageDemoClaimSaveSource({
      claimTokenHash: null,
      continuationTokenHash: CONTINUATION_TOKEN_HASH,
    });

    expect(source.kind).toBe("pending");
    expect(source).toMatchObject({ claimId: CLAIM_ID });
  });

  it("does not resurrect an expired claim when no valid continuation token is present", async () => {
    mockTables({
      claim: buildClaim({ expires_at: past(20) }),
    });

    const source = await loadHomepageDemoClaimSaveSource({
      claimTokenHash: CLAIM_TOKEN_HASH,
    });

    expect(source.kind).toBe("rpc_replay");
  });
});

describe("preserving the deadline shown in the demo", () => {
  async function reviewAndSave(project: TextExtractedProjectMetadata) {
    const task = buildDraft().normalized_result.tasks[0];
    const result = { project, tasks: [task, { ...task, task_title: "Send files" }] };
    if (!isHomepageDemoJsonObject(result)) throw new Error("Invalid fixture");
    const review = createHomepageDemoPublicReviewPayload({
      trialId: TRIAL_ID, draftId: DRAFT_ID, trialStatus: "review_ready", draftStatus: "ready",
      inputType: "text", normalizedResult: result, editedResult: null,
      expiresAt: new Date(future(10)), draftUpdatedAt: new Date().toISOString(),
    });
    mockTables({ claim: buildClaim(), draft: buildDraft({ normalized_result: result }) });
    const source = await loadHomepageDemoClaimSaveSource({
      claimTokenHash: CLAIM_TOKEN_HASH, continuationTokenHash: null,
    });
    if (source.kind !== "pending") throw new Error("Missing pending claim");
    const prepared = prepareProjectImportPersistenceInput(
      [source.projectGroup], HOMEPAGE_DEMO_CLAIM_IMPORT_PERSISTENCE_OPTIONS
    );
    return { review, group: prepared.payloadJson[0], requestHash: prepared.requestHash };
  }

  it("shows and saves a confirmed calendar date without a check phrase", async () => {
    const { review, group } = await reviewAndSave({
      deadline_text: "2026-12-18",
      deadline_sources: [{ quotes: ["Deliver by Friday, December 18"] }],
    });
    expect(draftDeadline(review).quote).toBeNull();
    expect(group.project).toMatchObject({ deadline_date: "2026-12-18" });
  });

  it("keeps a project suggestion, its check phrase and no inherited task dates", async () => {
    const { review, group } = await reviewAndSave({
      deadline_sources: [{ quotes: ["Deliver by Friday, December 18"], choices: ["2026-12-18"] }],
    });
    expect(review.deadlineDate).toBe("2026-12-18");
    expect(draftDeadline(review).quote).toBeTruthy();
    expect(group.project).toMatchObject({
      deadline_text: draftDeadline(review).quote, deadline_date: review.deadlineDate,
    });
    expect(group.tasks).toMatchObject([{ deadline_date: null }, { deadline_date: null }]);
  });

  it("keeps a task-only suggestion on the right task and hashes the selected day", async () => {
    const suggested = (day: string) => reviewAndSave({
      deadline_sources: [{ task_index: 1, quotes: ["Send files by next Wednesday"], choices: [day] }],
    });
    const { review, group, requestHash } = await suggested("2026-12-16");
    expect(draftDeadline(review).task).toBe("Send files");
    expect(displayDeadline(review.subtasks[1]).quote).toBe("by next Wednesday");
    expect(group.project).toMatchObject({ deadline_date: null });
    expect(group.tasks).toMatchObject([
      { deadline_date: null },
      { deadline_text: "by next Wednesday", deadline_date: "2026-12-16" },
    ]);
    expect((await suggested("2026-12-23")).requestHash).not.toBe(requestHash);
  });

  it("preserves legacy evidence and prefers a confirmed day over a suggestion", async () => {
    const legacy = { deadline_review_quote: "by Friday", deadline_review_date: "2026-12-18" };
    expect((await reviewAndSave(legacy)).group.project).toMatchObject({
      deadline_date: "2026-12-18", deadline_text: "by Friday",
    });
    expect((await reviewAndSave({ ...legacy, deadline_text: "2026-12-25" })).group.project)
      .toMatchObject({ deadline_date: "2026-12-25" });
  });
});

describe("claimHomepageDemoProject - v2 RPC contract", () => {
  it("passes both authority hashes to claim_homepage_demo_project_v2", async () => {
    rpcMock.mockResolvedValueOnce({
      data: [
        {
          outcome: "saved",
          saved_project_id: "99999999-9999-4999-8999-999999999999",
          created: true,
        },
      ],
      error: null,
    });

    await claimHomepageDemoProject({
      claimTokenHash: CLAIM_TOKEN_HASH,
      continuationTokenHash: CONTINUATION_TOKEN_HASH,
      authenticatedUserId: USER_ID,
      requestHash: REQUEST_HASH,
      importGroups: [{ title: "Demo", tasks: [] }],
      duplicateCheckPassed: true,
    });

    expect(rpcMock).toHaveBeenCalledWith("claim_homepage_demo_project_v2", {
      p_claim_token_hash: CLAIM_TOKEN_HASH,
      p_auth_continuation_token_hash: CONTINUATION_TOKEN_HASH,
      p_authenticated_user_id: USER_ID,
      p_request_hash: REQUEST_HASH,
      p_import_groups: [{ title: "Demo", tasks: [] }],
      p_duplicate_check_passed: true,
    });
  });
});
