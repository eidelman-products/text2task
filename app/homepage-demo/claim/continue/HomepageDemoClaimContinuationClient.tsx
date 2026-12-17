"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { AuthCard, AuthNotice } from "@/app/components/auth/auth-shell";
import { Dialog } from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/primitives";

import { HOMEPAGE_DEMO_CLAIM_LOGIN_PATH } from "@/lib/auth/homepage-demo-auth-intent";
import { readHomepageDemoClientJsonResponse } from "@/lib/homepage-demo/client-response-reader";

const CLAIM_SAVE_ENDPOINT = "/api/homepage-demo/claim/save" as const;
const CLAIM_SAVE_ANYWAY_ENDPOINT =
  "/api/homepage-demo/claim/save-anyway" as const;
const DASHBOARD_DESTINATION = "/dashboard" as const;
const CLAIM_RESPONSE_MAX_BYTES = 16 * 1024;
const HEADING_ID = "homepage-demo-claim-continuation-heading";

type DuplicateNotice = "default" | "confirm_again" | "save_failed";
type FailedClaimOperation = "normal_save" | "save_anyway";

type ClaimContinuationState =
  | Readonly<{ status: "review" }>
  | Readonly<{ status: "claiming" }>
  | Readonly<{
      status: "duplicate_detected";
      notice: DuplicateNotice;
    }>
  | Readonly<{ status: "saving_anyway" }>
  | Readonly<{ status: "expired" }>
  | Readonly<{ status: "claim_unavailable" }>
  | Readonly<{
      status: "temporarily_unavailable";
      failedOperation: FailedClaimOperation;
    }>;

type ClaimSaveResult =
  | "saved"
  | "already_claimed"
  | "duplicate_detected"
  | "expired"
  | "claim_unavailable"
  | "unauthorized"
  | "temporarily_unavailable";

type ClaimSaveAnywayResult =
  | "saved"
  | "already_claimed"
  | "duplicate_detected"
  | "duplicate_authority_unavailable"
  | "duplicate_authority_expired"
  | "expired"
  | "claim_unavailable"
  | "unauthorized"
  | "temporarily_unavailable";

type JsonRecord = Record<string, unknown>;
type DataPropertyDescriptor = PropertyDescriptor & Readonly<{ value: unknown }>;

export default function HomepageDemoClaimContinuationClient({
  email, accountId, hasDraft,
}: { email: string; accountId: string; hasDraft: boolean }) {
  const [state, setState] = useState<ClaimContinuationState>({ status: "review" });
  const requestInFlightRef = useRef(false);
  const requestRunIdRef = useRef(0);
  const mountedRef = useRef(true);

  const beginRequest = useCallback(() => {
    if (requestInFlightRef.current) {
      return null;
    }

    requestInFlightRef.current = true;
    requestRunIdRef.current += 1;

    return requestRunIdRef.current;
  }, []);

  const isActiveRequest = useCallback((requestRunId: number) => {
    return mountedRef.current && requestRunIdRef.current === requestRunId;
  }, []);

  const finishRequest = useCallback((requestRunId: number) => {
    if (requestRunIdRef.current === requestRunId) {
      requestInFlightRef.current = false;
    }
  }, []);

  const goToDashboard = useCallback(() => {
    if (requestInFlightRef.current) {
      return;
    }

    window.location.replace(DASHBOARD_DESTINATION);
  }, []);

  const attemptClaimSave = useCallback(async () => {
    const requestRunId = beginRequest();

    if (requestRunId === null) {
      return;
    }

    setState({ status: "claiming" });

    try {
      const result = await requestClaimSave(accountId);

      if (!isActiveRequest(requestRunId)) {
        return;
      }

      switch (result) {
        case "saved":
        case "already_claimed":
          window.location.replace(DASHBOARD_DESTINATION);
          return;
        case "duplicate_detected":
          setState({ status: "duplicate_detected", notice: "default" });
          return;
        case "expired":
          setState({ status: "expired" });
          return;
        case "claim_unavailable":
          setState({ status: "claim_unavailable" });
          return;
        case "unauthorized":
          window.location.replace(HOMEPAGE_DEMO_CLAIM_LOGIN_PATH);
          return;
        case "temporarily_unavailable":
          setState({
            status: "temporarily_unavailable",
            failedOperation: "normal_save",
          });
          return;
      }
    } catch {
      if (isActiveRequest(requestRunId)) {
        setState({
          status: "temporarily_unavailable",
          failedOperation: "normal_save",
        });
      }
    } finally {
      finishRequest(requestRunId);
    }
  }, [accountId, beginRequest, finishRequest, isActiveRequest]);

  const attemptSaveAnyway = useCallback(async () => {
    const requestRunId = beginRequest();

    if (requestRunId === null) {
      return;
    }

    setState({ status: "saving_anyway" });

    try {
      const result = await requestClaimSaveAnyway(accountId);

      if (!isActiveRequest(requestRunId)) {
        return;
      }

      switch (result) {
        case "saved":
        case "already_claimed":
          window.location.replace(DASHBOARD_DESTINATION);
          return;
        case "duplicate_authority_unavailable":
        case "duplicate_authority_expired": {
          let refreshResult: ClaimSaveResult;

          try {
            refreshResult = await requestClaimSave(accountId);
          } catch {
            if (isActiveRequest(requestRunId)) {
              setState({
                status: "temporarily_unavailable",
                failedOperation: "normal_save",
              });
            }

            return;
          }

          if (!isActiveRequest(requestRunId)) {
            return;
          }

          switch (refreshResult) {
            case "saved":
            case "already_claimed":
              window.location.replace(DASHBOARD_DESTINATION);
              return;
            case "duplicate_detected":
              setState({
                status: "duplicate_detected",
                notice: "confirm_again",
              });
              return;
            case "expired":
              setState({ status: "expired" });
              return;
            case "claim_unavailable":
              setState({ status: "claim_unavailable" });
              return;
            case "unauthorized":
              window.location.replace(HOMEPAGE_DEMO_CLAIM_LOGIN_PATH);
              return;
            case "temporarily_unavailable":
              setState({
                status: "temporarily_unavailable",
                failedOperation: "normal_save",
              });
              return;
          }
        }
        case "duplicate_detected":
          setState({
            status: "duplicate_detected",
            notice: "confirm_again",
          });
          return;
        case "expired":
          setState({ status: "expired" });
          return;
        case "claim_unavailable":
          setState({ status: "claim_unavailable" });
          return;
        case "unauthorized":
          window.location.replace(HOMEPAGE_DEMO_CLAIM_LOGIN_PATH);
          return;
        case "temporarily_unavailable":
          setState({
            status: "temporarily_unavailable",
            failedOperation: "save_anyway",
          });
          return;
      }
    } catch {
      if (isActiveRequest(requestRunId)) {
        setState({
          status: "temporarily_unavailable",
          failedOperation: "save_anyway",
        });
      }
    } finally {
      finishRequest(requestRunId);
    }
  }, [accountId, beginRequest, finishRequest, isActiveRequest]);

  const returnToDuplicateConfirmation = useCallback(() => {
    if (requestInFlightRef.current) {
      return;
    }

    setState({ status: "duplicate_detected", notice: "save_failed" });
  }, []);

  const returnToReview = useCallback(() => {
    if (requestInFlightRef.current) {
      return;
    }

    setState({ status: "review" });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRunIdRef.current += 1;
      requestInFlightRef.current = false;
    };
  }, []);

  if (state.status === "review" || state.status === "duplicate_detected") {
    return (
      <>
        <ClaimReview email={email} hasDraft={hasDraft} onSave={attemptClaimSave} />
        {state.status === "duplicate_detected" && (
          <Dialog
            open
            onClose={returnToReview}
            closeLabel="Close duplicate warning"
            title="A similar project was found"
            description="Text2Task found a potentially similar project in your account. You can return to your dashboard or save another copy."
            footer={
              <>
                <Button variant="secondary" onClick={goToDashboard}>
                  Go to dashboard
                </Button>
                <Button onClick={attemptSaveAnyway}>Save anyway</Button>
              </>
            }
          >
            {renderDuplicateNotice(state.notice)}
          </Dialog>
        )}
      </>
    );
  }

  return (
    <ClaimContinuationStatus
      state={state}
      onRetry={attemptClaimSave}
      onBackToConfirmation={returnToDuplicateConfirmation}
      retryDisabled={state.status === "claiming" || state.status === "saving_anyway"}
    />
  );
}

function ClaimReview({
  email,
  hasDraft,
  onSave,
}: {
  email: string;
  hasDraft: boolean;
  onSave: () => void;
}) {
  const account = (
    <div>
      <p className="tt-auth-small">Signed in as</p>
      <bdi className="tt-auth-account" style={{ overflowWrap: "anywhere" }}>{email}</bdi>
    </div>
  );

  if (!hasDraft) {
    return (
      <AuthCard
        title="Email confirmed"
        lead="Your project hasn't been saved here. Go back to the window where you created it and log in there to finish saving."
      >
        {account}
        <Link href="/dashboard" className="tt-button tt-focus" data-variant="primary" data-size="lg">
          Go to dashboard
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Save your demo project"
      lead="Save the project from this browser to this account."
    >
      <div className="tt-auth-actions">
        {account}
        <Button size="lg" onClick={onSave}>Save to my workspace</Button>
        <Link href="/dashboard" className="tt-button tt-focus" data-variant="text" data-size="lg">
          Go to dashboard
        </Link>
      </div>
      <p className="tt-auth-small">
        Wrong account? Go to the dashboard and sign out first.
      </p>
    </AuthCard>
  );
}

function ClaimProgress({ title, body }: { title: string; body: string }) {
  return (
    <section className="tt-auth-card" aria-labelledby={HEADING_ID}>
      <div role="status" aria-live="polite" className="tt-auth-header">
        <span className="tt-spinner" aria-hidden="true" style={{ color: "var(--tt-brand)", fontSize: 20 }} />
        <h1 id={HEADING_ID} className="tt-heading">{title}</h1>
        <p>{body}</p>
      </div>
    </section>
  );
}

function ClaimProblem({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <section className="tt-auth-card" aria-labelledby={HEADING_ID}>
      <div role="alert" className="tt-auth-header">
        <h1 id={HEADING_ID} className="tt-heading">{title}</h1>
        <p>{body}</p>
      </div>
      <div className="tt-auth-actions">{children}</div>
    </section>
  );
}

function ClaimContinuationStatus({
  state,
  onRetry,
  onBackToConfirmation,
  retryDisabled,
}: {
  state: Exclude<ClaimContinuationState, Readonly<{ status: "review" | "duplicate_detected" }>>;
  onRetry: () => void;
  onBackToConfirmation: () => void;
  retryDisabled: boolean;
}) {
  switch (state.status) {
    case "claiming":
      return (
        <ClaimProgress
          title="Saving your project..."
          body="We are saving your prepared project to your workspace."
        />
      );
    case "saving_anyway":
      return (
        <ClaimProgress
          title="Saving another copy..."
          body="We are saving this prepared project to your workspace."
        />
      );
    case "expired":
    case "claim_unavailable":
      return (
        <ClaimProblem
          title={state.status === "expired"
            ? "This project preview has expired."
            : "This project preview is no longer available."}
          body="Check your dashboard for a previous save. If it isn’t there, return to the homepage to create a new preview."
        >
          <Link href="/" className="tt-button tt-focus" data-variant="primary" data-size="lg">
            Return to homepage
          </Link>
          <Link href="/dashboard" className="tt-button tt-focus" data-variant="text" data-size="lg">
            Go to dashboard
          </Link>
        </ClaimProblem>
      );
    case "temporarily_unavailable":
      if (state.failedOperation === "save_anyway") {
        return (
          <ClaimProblem
            title="We couldn't save another copy right now."
            body="Please try again."
          >
            <Button size="lg" onClick={onBackToConfirmation} disabled={retryDisabled}>
              Back to confirmation
            </Button>
          </ClaimProblem>
        );
      }

      return (
        <ClaimProblem
          title="We couldn't save your project right now."
          body="Please try again."
        >
          <Button size="lg" onClick={onRetry} disabled={retryDisabled}>
            Try again
          </Button>
        </ClaimProblem>
      );
  }
}

async function requestClaimSave(accountId: string): Promise<ClaimSaveResult> {
  const response = await fetch(CLAIM_SAVE_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Demo-Account": accountId,
    },
    body: "{}",
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });

  return parseClaimSaveResponse(response);
}

async function requestClaimSaveAnyway(accountId: string): Promise<ClaimSaveAnywayResult> {
  const response = await fetch(CLAIM_SAVE_ANYWAY_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Demo-Account": accountId,
    },
    body: "{}",
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });

  return parseClaimSaveAnywayResponse(response);
}

async function parseClaimSaveResponse(
  response: Response
): Promise<ClaimSaveResult> {
  if (response.redirected) {
    return "temporarily_unavailable";
  }

  if (!hasJsonContentType(response.headers)) {
    return "temporarily_unavailable";
  }

  const body = await readHomepageDemoClientJsonResponse(
    response,
    CLAIM_RESPONSE_MAX_BYTES
  );

  if (!isJsonRecord(body)) {
    return "temporarily_unavailable";
  }

  if (response.status === 200) {
    return parseSuccessResponse(body);
  }

  if (response.status === 409) {
    return hasExactStringCode(body, "duplicate_detected")
      ? "duplicate_detected"
      : "temporarily_unavailable";
  }

  if (response.status === 410) {
    return hasExactStringCode(body, "expired")
      ? "expired"
      : "temporarily_unavailable";
  }

  if (response.status === 404) {
    return hasExactStringCode(body, "claim_unavailable")
      ? "claim_unavailable"
      : "temporarily_unavailable";
  }

  if (response.status === 401) {
    return hasExactStringCode(body, "unauthorized")
      ? "unauthorized"
      : "temporarily_unavailable";
  }

  if (response.status === 503) {
    return hasExactStringCode(body, "temporarily_unavailable")
      ? "temporarily_unavailable"
      : "temporarily_unavailable";
  }

  return "temporarily_unavailable";
}

async function parseClaimSaveAnywayResponse(
  response: Response
): Promise<ClaimSaveAnywayResult> {
  if (response.redirected) {
    return "temporarily_unavailable";
  }

  if (!hasJsonContentType(response.headers)) {
    return "temporarily_unavailable";
  }

  const body = await readHomepageDemoClientJsonResponse(
    response,
    CLAIM_RESPONSE_MAX_BYTES
  );

  if (!isJsonRecord(body)) {
    return "temporarily_unavailable";
  }

  if (response.status === 200) {
    return parseSuccessResponse(body);
  }

  if (response.status === 401) {
    return hasExactStringCode(body, "unauthorized")
      ? "unauthorized"
      : "temporarily_unavailable";
  }

  if (response.status === 404) {
    return hasExactStringCode(body, "claim_unavailable")
      ? "claim_unavailable"
      : "temporarily_unavailable";
  }

  if (response.status === 409) {
    if (hasExactStringCode(body, "duplicate_authority_unavailable")) {
      return "duplicate_authority_unavailable";
    }

    return hasExactStringCode(body, "duplicate_detected")
      ? "duplicate_detected"
      : "temporarily_unavailable";
  }

  if (response.status === 410) {
    if (hasExactStringCode(body, "duplicate_authority_expired")) {
      return "duplicate_authority_expired";
    }

    return hasExactStringCode(body, "expired")
      ? "expired"
      : "temporarily_unavailable";
  }

  if (response.status === 503) {
    return hasExactStringCode(body, "temporarily_unavailable")
      ? "temporarily_unavailable"
      : "temporarily_unavailable";
  }

  if (
    response.status === 400 ||
    response.status === 403 ||
    response.status === 413 ||
    response.status === 415
  ) {
    return hasExactStringCode(body, "invalid_request")
      ? "temporarily_unavailable"
      : "temporarily_unavailable";
  }

  return "temporarily_unavailable";
}

function hasJsonContentType(headers: Headers): boolean {
  const contentType = headers.get("content-type");

  if (contentType === null) {
    return false;
  }

  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase();

  return mediaType === "application/json";
}

function parseSuccessResponse(body: JsonRecord): ClaimSaveResult {
  const record = readExactPlainRecord(body, ["code", "destination", "created"]);

  if (
    record.code === "saved" &&
    record.destination === DASHBOARD_DESTINATION &&
    record.created === true
  ) {
    return "saved";
  }

  if (
    record.code === "already_claimed" &&
    record.destination === DASHBOARD_DESTINATION &&
    record.created === false
  ) {
    return "already_claimed";
  }

  return "temporarily_unavailable";
}

function hasExactStringCode(
  body: JsonRecord,
  code: ClaimSaveResult | ClaimSaveAnywayResult | "invalid_request"
): boolean {
  const record = readExactPlainRecord(body, ["code"]);

  return record.code === code;
}

function renderDuplicateNotice(notice: DuplicateNotice) {
  switch (notice) {
    case "default":
      return null;
    case "confirm_again":
      return (
        <AuthNotice tone="warning">
          Please confirm again before saving another copy.
        </AuthNotice>
      );
    case "save_failed":
      return (
        <AuthNotice tone="error">
          We couldn&apos;t save another copy. Please try again.
        </AuthNotice>
      );
  }
}

function readExactPlainRecord(
  value: JsonRecord,
  expectedKeys: readonly string[]
): JsonRecord {
  let descriptors: PropertyDescriptorMap;

  try {
    descriptors = Object.getOwnPropertyDescriptors(value);
  } catch {
    return {};
  }

  const propertyKeys = Reflect.ownKeys(descriptors);

  if (
    propertyKeys.length !== expectedKeys.length ||
    propertyKeys.some((propertyKey) => typeof propertyKey !== "string")
  ) {
    return {};
  }

  const record: JsonRecord = {};

  for (const key of expectedKeys) {
    const descriptor = descriptors[key];

    if (!isEnumerableDataDescriptor(descriptor)) {
      return {};
    }

    record[key] = descriptor.value;
  }

  return record;
}

function isJsonRecord(value: unknown): value is JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  try {
    const prototype = Object.getPrototypeOf(value);

    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function isEnumerableDataDescriptor(
  descriptor: PropertyDescriptor | undefined
): descriptor is DataPropertyDescriptor {
  return (
    descriptor !== undefined &&
    descriptor.enumerable === true &&
    "value" in descriptor &&
    descriptor.get === undefined &&
    descriptor.set === undefined
  );
}
