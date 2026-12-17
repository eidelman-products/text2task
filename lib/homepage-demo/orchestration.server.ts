import "server-only";

import type { AiProviderContext, AiProviderUsage } from "@/lib/ai/provider-usage.server";

import {
  admitHomepageDemoTrial,
  recordHomepageDemoChallengeFailure,
} from "@/lib/homepage-demo/admission-repository.server";
import { verifyHomepageDemoChallenge } from "@/lib/homepage-demo/challenge-verification.server";
import {
  HomepageDemoOrchestrationError,
  HomepageDemoRepositoryError,
  isHomepageDemoChallengeError,
  isHomepageDemoExtractionError,
  isHomepageDemoIdentityError,
  isHomepageDemoOrchestrationError,
  isHomepageDemoRepositoryError,
} from "@/lib/homepage-demo/errors";
import {
  extractHomepageDemoImage,
  extractHomepageDemoText,
} from "@/lib/homepage-demo/extraction-adapter.server";
import { validateHomepageDemoTextInput } from "@/lib/homepage-demo/extraction-validation.server";
import {
  validateHomepageDemoImageInput,
  type HomepageDemoValidatedImage,
} from "@/lib/homepage-demo/image-validation.server";
import {
  completeHomepageDemoProcessing,
  failHomepageDemoProcessing,
  startHomepageDemoProcessing,
  recordDemoUsage,
} from "@/lib/homepage-demo/processing-repository.server";
import { createHomepageDemoCapacityLeaseToken } from "@/lib/homepage-demo/tokens.server";
import type {
  HomepageDemoAdmissionDecision,
  HomepageDemoAdmissionResult,
  HomepageDemoProcessingCompletionResult,
  HomepageDemoTextExtractionArtifact,
  HomepageDemoTrialInputType,
} from "@/lib/homepage-demo/types";

type HomepageDemoTextTrialNotAdmittedDecision = Exclude<
  HomepageDemoAdmissionDecision,
  "admitted" | "review_ready"
>;

type HomepageDemoTextTrialFailureCode =
  | "orchestration_start_failed"
  | "text_extraction_timeout"
  | "text_extraction_invalid_result"
  | "text_extraction_unavailable"
  | "image_extraction_timeout"
  | "image_extraction_invalid_result"
  | "image_extraction_unavailable"
  | "orchestration_completion_failed"
  | "orchestration_unexpected_failure";

export type HomepageDemoTextTrialIdentity = Readonly<{
  publicTokenHash: string;
  sessionTokenHash: string;
  deviceTokenHash: string;
  ipIdentityDigest: string;
  idempotencyKeyHash: string;
}>;

export type OrchestrateHomepageDemoTextTrialInput = Readonly<{
  text: unknown;
  timeZone?: string;
  challengeToken: unknown;
  remoteIp?: string | null;
  identity: HomepageDemoTextTrialIdentity;
}>;

export type OrchestrateHomepageDemoImageTrialInput = Readonly<{
  image: unknown;
  timeZone?: string;
  challengeToken: unknown;
  remoteIp?: string | null;
  identity: HomepageDemoTextTrialIdentity;
}>;

export type HomepageDemoTextTrialNotAdmittedAdmissionResult =
  HomepageDemoAdmissionResult &
    Readonly<{
      decision: HomepageDemoTextTrialNotAdmittedDecision;
    }>;

export type HomepageDemoTextTrialOrchestrationResult =
  | Readonly<{
      outcome: "challenge_failed";
      blocked: boolean;
    }>
  | Readonly<{
      outcome: "not_admitted";
      admission: HomepageDemoTextTrialNotAdmittedAdmissionResult;
    }>
  | Readonly<{
      outcome: "review_ready";
      source: "admission";
      attemptId: string;
      trialId: string;
      trialStatus: "review_ready";
      trialExpiresAt: Date;
      idempotent: true;
    }>
  | Readonly<{
      outcome: "review_ready";
      source: "completion";
      attemptId: string;
      trialId: string;
      draftId: string;
      attemptStatus: "review_ready";
      trialStatus: "review_ready";
      draftStatus: "ready";
      providerCallStartedAt: Date;
      providerCallCompletedAt: Date;
      reviewReadyAt: Date;
      idempotent: boolean;
    }>;

type HomepageDemoTrialWorkload = Readonly<{
  inputType: HomepageDemoTrialInputType;
  extract: (provider: AiProviderContext) => Promise<HomepageDemoTextExtractionArtifact>;
}>;

type TrialOrchestrationInput = Readonly<{
  challengeToken: unknown;
  remoteIp?: string | null;
  identity: HomepageDemoTextTrialIdentity;
}>;

type AdmittedProcessingInput = Readonly<{
  attemptId: string;
  capacityLeaseToken: string;
  workload: HomepageDemoTrialWorkload;
}>;

type FailureCleanupInput = Readonly<{
  attemptId: string;
  capacityLeaseToken: string;
  failureCode: HomepageDemoTextTrialFailureCode;
}>;

export async function orchestrateHomepageDemoTextTrial(
  input: OrchestrateHomepageDemoTextTrialInput
): Promise<HomepageDemoTextTrialOrchestrationResult> {
  try {
    // Input is validated before the challenge, admission or any AI call.
    const validatedText = validateHomepageDemoTextInput(input.text);

    return await orchestrateHomepageDemoTrialInternal(input, {
      inputType: "text",
      extract: (provider) => extractHomepageDemoText(validatedText, input.timeZone, provider),
    });
  } catch (error) {
    throw toSanitizedOrchestrationError(error);
  }
}

/*
  Screenshot trials take exactly the same path as text trials: the same
  Turnstile challenge, the same admission RPC (rate limits, one trial per
  session/device, concurrency and budget, with the image cost weight from
  homepage_demo_admission_config), and the same processing lease and cost
  accounting. Only the input validation and the extraction call differ.
*/
export async function orchestrateHomepageDemoImageTrial(
  input: OrchestrateHomepageDemoImageTrialInput
): Promise<HomepageDemoTextTrialOrchestrationResult> {
  try {
    const validatedImage: HomepageDemoValidatedImage =
      validateHomepageDemoImageInput(input.image);

    return await orchestrateHomepageDemoTrialInternal(input, {
      inputType: "image",
      extract: (provider) => extractHomepageDemoImage(validatedImage, input.timeZone, provider),
    });
  } catch (error) {
    throw toSanitizedOrchestrationError(error);
  }
}

async function orchestrateHomepageDemoTrialInternal(
  input: TrialOrchestrationInput,
  workload: HomepageDemoTrialWorkload
): Promise<HomepageDemoTextTrialOrchestrationResult> {
  const challengeResult = await verifyHomepageDemoChallenge({
    token: input.challengeToken,
    remoteIp: input.remoteIp ?? null,
  });

  if (!challengeResult.verified) {
    const challengeFailure = await recordHomepageDemoChallengeFailure({
      ipIdentityDigest: input.identity.ipIdentityDigest,
    });

    return {
      outcome: "challenge_failed",
      blocked: challengeFailure.blocked,
    };
  }

  const { token: capacityLeaseToken } = createHomepageDemoCapacityLeaseToken();
  const admission = await admitHomepageDemoTrial({
    publicTokenHash: input.identity.publicTokenHash,
    sessionTokenHash: input.identity.sessionTokenHash,
    deviceTokenHash: input.identity.deviceTokenHash,
    ipIdentityDigest: input.identity.ipIdentityDigest,
    idempotencyKeyHash: input.identity.idempotencyKeyHash,
    capacityLeaseToken,
    inputType: workload.inputType,
  });

  if (admission.decision === "review_ready") {
    return toAdmissionReviewReadyResult(admission);
  }

  if (admission.decision !== "admitted") {
    return {
      outcome: "not_admitted",
      admission: toNotAdmittedAdmissionResult(admission),
    };
  }

  if (admission.attemptId === null) {
    throw new HomepageDemoRepositoryError("repository_unavailable");
  }

  return await processAdmittedTrial({
    attemptId: admission.attemptId,
    capacityLeaseToken,
    workload,
  });
}

async function processAdmittedTrial({
  attemptId,
  capacityLeaseToken,
  workload,
}: AdmittedProcessingInput): Promise<HomepageDemoTextTrialOrchestrationResult> {
  try {
    await retryRepositoryUnavailableOnce(() =>
      startHomepageDemoProcessing({
        attemptId,
        capacityLeaseToken,
      })
    );
  } catch (error) {
    await failAdmittedAttemptOrThrowCleanupError({
      attemptId,
      capacityLeaseToken,
      failureCode: "orchestration_start_failed",
    });
    throw toSanitizedOrchestrationError(error);
  }

  let extractionArtifact: HomepageDemoTextExtractionArtifact;

  try {
    let receipt: AiProviderUsage | undefined;
    try {
      extractionArtifact = await workload.extract({
        signal: new AbortController().signal,
        recordUsage: (usage) => { receipt = usage; },
      });
    } finally {
      // Billable responses include invalid JSON and truncated outputs.
      if (receipt) await recordDemoUsage(attemptId, workload.inputType, receipt);
    }
  } catch (error) {
    await failAdmittedAttemptOrThrowCleanupError({
      attemptId,
      capacityLeaseToken,
      failureCode: toExtractionFailureCode(error, workload.inputType),
    });
    throw toSanitizedOrchestrationError(error);
  }

  try {
    const completion = await retryRepositoryUnavailableOnce(() =>
      completeHomepageDemoProcessing({
        attemptId,
        capacityLeaseToken,
        normalizedResult: extractionArtifact.normalizedResult,
        schemaVersion: extractionArtifact.schemaVersion,
        engineVersion: extractionArtifact.engineVersion,
      })
    );

    return toCompletionReviewReadyResult(completion);
  } catch (error) {
    await failAdmittedAttemptOrThrowCleanupError({
      attemptId,
      capacityLeaseToken,
      failureCode: "orchestration_completion_failed",
    });
    throw toSanitizedOrchestrationError(error);
  }
}

async function retryRepositoryUnavailableOnce<T>(
  operation: () => Promise<T>
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isRepositoryUnavailable(error)) {
      throw error;
    }
  }

  return await operation();
}

async function failAdmittedAttemptOrThrowCleanupError({
  attemptId,
  capacityLeaseToken,
  failureCode,
}: FailureCleanupInput): Promise<void> {
  try {
    await retryRepositoryUnavailableOnce(() =>
      failHomepageDemoProcessing({
        attemptId,
        capacityLeaseToken,
        failureCode,
      })
    );
  } catch {
    throw new HomepageDemoOrchestrationError("processing_cleanup_unavailable");
  }
}

function toAdmissionReviewReadyResult(
  admission: HomepageDemoAdmissionResult
): HomepageDemoTextTrialOrchestrationResult {
  if (
    admission.attemptId === null ||
    admission.trialId === null ||
    admission.trialStatus !== "review_ready" ||
    admission.trialExpiresAt === null ||
    admission.idempotent !== true
  ) {
    throw new HomepageDemoRepositoryError("repository_unavailable");
  }

  return {
    outcome: "review_ready",
    source: "admission",
    attemptId: admission.attemptId,
    trialId: admission.trialId,
    trialStatus: admission.trialStatus,
    trialExpiresAt: admission.trialExpiresAt,
    idempotent: true,
  };
}

function toCompletionReviewReadyResult(
  completion: HomepageDemoProcessingCompletionResult
): HomepageDemoTextTrialOrchestrationResult {
  return {
    outcome: "review_ready",
    source: "completion",
    attemptId: completion.attemptId,
    trialId: completion.trialId,
    draftId: completion.draftId,
    attemptStatus: completion.attemptStatus,
    trialStatus: completion.trialStatus,
    draftStatus: completion.draftStatus,
    providerCallStartedAt: completion.providerCallStartedAt,
    providerCallCompletedAt: completion.providerCallCompletedAt,
    reviewReadyAt: completion.reviewReadyAt,
    idempotent: completion.idempotent,
  };
}

function toNotAdmittedAdmissionResult(
  admission: HomepageDemoAdmissionResult
): HomepageDemoTextTrialNotAdmittedAdmissionResult {
  if (!isNotAdmittedAdmissionDecision(admission.decision)) {
    throw new HomepageDemoRepositoryError("repository_unavailable");
  }

  return admission as HomepageDemoTextTrialNotAdmittedAdmissionResult;
}

function isNotAdmittedAdmissionDecision(
  decision: HomepageDemoAdmissionDecision
): decision is HomepageDemoTextTrialNotAdmittedDecision {
  switch (decision) {
    case "demo_disabled":
    case "workload_disabled":
    case "rate_limited":
    case "trial_already_used":
    case "capacity_unavailable":
    case "budget_unavailable":
    case "processing_failed":
    case "trial_unavailable":
    case "expired":
      return true;

    case "admitted":
    case "review_ready":
      return false;
  }
}

function toExtractionFailureCode(
  error: unknown,
  inputType: HomepageDemoTrialInputType
): HomepageDemoTextTrialFailureCode {
  if (!isHomepageDemoExtractionError(error)) {
    return "orchestration_unexpected_failure";
  }

  const isImage = inputType === "image";

  switch (error.code) {
    case "text_extraction_timeout":
      return isImage ? "image_extraction_timeout" : "text_extraction_timeout";

    case "text_extraction_invalid_result":
    case "invalid_text_input":
    case "text_input_too_large":
    case "invalid_image_input":
    case "image_input_too_large":
      return isImage
        ? "image_extraction_invalid_result"
        : "text_extraction_invalid_result";

    case "text_extraction_unavailable":
      return isImage
        ? "image_extraction_unavailable"
        : "text_extraction_unavailable";
  }
}

function isRepositoryUnavailable(error: unknown): boolean {
  return (
    isHomepageDemoRepositoryError(error) &&
    error.code === "repository_unavailable"
  );
}

function toSanitizedOrchestrationError(error: unknown): Error {
  if (
    isHomepageDemoRepositoryError(error) ||
    isHomepageDemoIdentityError(error) ||
    isHomepageDemoExtractionError(error) ||
    isHomepageDemoChallengeError(error) ||
    isHomepageDemoOrchestrationError(error)
  ) {
    return error;
  }

  return new HomepageDemoOrchestrationError("orchestration_unavailable");
}
