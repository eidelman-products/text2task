"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type MutableRefObject,
} from "react";

import {
  CLAIM_SIGNUP_PATH,
  parseClaimPrepareResponse,
  parseReviewApiResponse,
  trackDemoAccountCtaClicked,
} from "@/app/homepage-demo/review/HomepageDemoReviewClient";
import { displayDeadline, draftDeadline, formatBudget, type HomepageDemoPublicReviewDraft } from "@/lib/homepage-demo/draft-display";
import {
  isHomepageDemoOpaqueToken,
  parseHomepageDemoBootstrapClientResponse,
  parseHomepageDemoExtractClientResponse,
  readHomepageDemoClientJsonResponse,
  type HomepageDemoExtractPublicResponseCode,
} from "@/lib/homepage-demo/client-response-reader";

import {
  HomepageDemoTurnstileClientError,
  createHomepageDemoTurnstileAdapter,
  type HomepageDemoTurnstileAdapter,
} from "./homepage-demo-turnstile.client";
import styles from "./homepage-live-demo.module.css";
import { useSignedInHint, WORKSPACE_LABEL, WORKSPACE_PATH } from "./signed-in-hint";
import {
  trackLiveDemoExampleClick,
  trackLiveDemoSubmit,
  trackLiveDemoSuccess,
} from "@/lib/analytics/events";

export type HomepageLiveDemoClientProps = Readonly<{
  turnstileSiteKey: string;
  /** Screenshot input. Off unless TEXT2TASK_HOMEPAGE_DEMO_IMAGE_ENABLED is set. */
  imageUploadEnabled?: boolean;
}>;

const BOOTSTRAP_API_PATH = "/api/homepage-demo/bootstrap";
const EXTRACT_API_PATH = "/api/homepage-demo/extract";
const REVIEW_API_PATH = "/api/homepage-demo/review";
const CLAIM_PREPARE_API_PATH = "/api/homepage-demo/claim/prepare";
const REVIEW_PAGE_PATH = "/homepage-demo/review";
const SIGNUP_PATH = "/signup";
const ANALYTICS_PAGE_PATH = "/";
const PUBLIC_RESPONSE_MAX_BYTES = 16 * 1024;
const TEXT_INPUT_MAX_CHARACTERS = 8000;
const TEXT_INPUT_MAX_UTF8_BYTES = TEXT_INPUT_MAX_CHARACTERS * 4;
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
const DRAFT_LOAD_ATTEMPTS = 6;
const DRAFT_LOAD_DELAY_MS = 700;
const DRAFT_TASKS_SHOWN = 5;
const DISALLOWED_CONTROL_CHARACTER_PATTERN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;

export const HOMEPAGE_LIVE_DEMO_SAMPLES = [
  {
    label: "Bakery website",
    text: "Hi! Can you update our homepage by Friday? We need the holiday menu, a new hero photo, and the contact form isn't sending emails. Budget is around $900. Thanks!",
  },
  {
    label: "Logo revisions",
    text: "Love the second logo! Can you try it in dark green, make the text a bit bigger and send 2 options by Friday? Budget stays at $900.",
  },
  {
    label: "Instagram posts",
    text: "We need 3 Instagram posts for the new winter menu by Friday: hot chocolate, cinnamon rolls and the soup of the day. Budget around $900.",
  },
] as const;

type LiveDemoStep =
  | "bootstrapping"
  | "verifying_challenge"
  | "extracting"
  | "loading_draft";

type LiveDemoInputType = "text" | "image";

type DemoFailure = Exclude<LiveDemoErrorCode, "rate_limited" | "trial_already_used" | "demo_busy">;

type LiveDemoState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "signup"; busy: boolean }>
  | Readonly<{ status: "working"; step: LiveDemoStep }>
  | Readonly<{
      status: "draft_ready";
      draft: HomepageDemoPublicReviewDraft;
      publicToken: string;
    }>
  | Readonly<{ status: "review_link"; publicToken: string }>
  | Readonly<{ status: "error"; code: DemoFailure; cloudflareCode?: string }>;

type ClaimState = "idle" | "preparing" | "failed";

type LiveDemoErrorCode =
  | "challenge_failed"
  | "expired"
  | "invalid_image_input"
  | "invalid_request"
  | "invalid_text_input"
  | "not_found"
  | "processing_conflict"
  | "processing_failed"
  | "processing_cleanup_unavailable"
  | "demo_busy"
  | "rate_limited"
  | "request_conflict"
  | "request_too_large"
  | "image_too_large"
  | "temporarily_unavailable"
  | "trial_already_used"
  | "trial_unavailable";

type ValidatedTextResult =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; code: Extract<LiveDemoErrorCode, "invalid_text_input" | "request_too_large"> }>;

type RunInput =
  | Readonly<{ kind: "text"; text: string; key: string }>
  | Readonly<{ kind: "image"; file: File; key: string }>;

type BootstrapTokens = Readonly<{
  idempotencyToken: string;
  publicToken: string;
  key: string;
}>;

class HomepageLiveDemoFlowError extends Error {
  readonly code: LiveDemoErrorCode;

  constructor(code: LiveDemoErrorCode) {
    super("Homepage Demo live demo flow failed.");
    this.name = "HomepageLiveDemoFlowError";
    this.code = code;
  }
}

class StaleHomepageLiveDemoRunError extends Error {
  constructor() {
    super("Homepage Demo live demo run is no longer active.");
    this.name = "StaleHomepageLiveDemoRunError";
  }
}

const textEncoder = new TextEncoder();

export default function HomepageLiveDemoClient({
  turnstileSiteKey,
  imageUploadEnabled = false,
}: HomepageLiveDemoClientProps) {
  const textAreaId = useId();
  const helpTextId = useId();
  const countTextId = useId();
  const resultHeadingId = useId();
  const fileInputId = useId();
  const [text, setText] = useState<string>(HOMEPAGE_LIVE_DEMO_SAMPLES[0].text);
  const [sampleIndex, setSampleIndex] = useState<number | null>(0);
  const [image, setImage] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [state, setState] = useState<LiveDemoState>({ status: "idle" });
  const [claimState, setClaimState] = useState<ClaimState>("idle");
  const signedIn = useSignedInHint();
  const activeControllerRef = useRef<AbortController | null>(null);
  const adapterPromiseRef = useRef<Promise<HomepageDemoTurnstileAdapter> | null>(
    null
  );
  const adapterRef = useRef<HomepageDemoTurnstileAdapter | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const bootstrapTokensRef = useRef<BootstrapTokens | null>(null);
  const mountedRef = useRef(false);
  const runIdRef = useRef(0);
  const submissionActiveRef = useRef(false);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileExecutionConsumedRef = useRef(false);

  const isWorking = state.status === "working";
  const isFinished =
    state.status === "draft_ready" || state.status === "review_link";
  const isInteractionDisabled = isWorking || isFinished;
  const isTextError =
    state.status === "error" &&
    image === null &&
    (state.code === "invalid_text_input" || state.code === "request_too_large");
  const characterCount = text.length;

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      submissionActiveRef.current = false;
      abortActiveRequest(activeControllerRef);
      disposeTurnstileAdapter(adapterRef, adapterPromiseRef);
    };
  }, []);

  useEffect(() => {
    if (state.status !== "error" && state.status !== "signup") {
      return;
    }

    if (isTextError) {
      textAreaRef.current?.focus();
      return;
    }

    alertRef.current?.focus();
  }, [isTextError, state.status]);

  function clearErrorState(): void {
    if (state.status === "error" || state.status === "signup") {
      setState({ status: "idle" });
    }
  }

  function handleTextChange(value: string): void {
    setText(value);
    setSampleIndex(null);
    clearErrorState();
  }

  function handleSamplePick(index: number): void {
    if (isInteractionDisabled) {
      return;
    }

    const sample = HOMEPAGE_LIVE_DEMO_SAMPLES[index];

    if (sample === undefined) {
      return;
    }

    trackLiveDemoExampleClick();
    setSampleIndex(index);
    setText(sample.text);
    clearErrorState();
  }

  function attachImage(file: File): void {
    setDragging(false);

    if (!imageUploadEnabled || isInteractionDisabled) {
      return;
    }

    if (!IMAGE_TYPES.some((type) => type === file.type)) {
      setState({ status: "error", code: "invalid_image_input" });
      return;
    }

    if (file.size > IMAGE_MAX_BYTES) {
      setState({ status: "error", code: "image_too_large" });
      return;
    }

    setImage(file);
    clearErrorState();
  }

  function removeImage(): void {
    setImage(null);
    clearErrorState();
    textAreaRef.current?.focus({ preventScroll: true });
  }

  function handlePaste(event: ClipboardEvent<HTMLFormElement>): void {
    if (!imageUploadEnabled) {
      return;
    }

    const pasted = Array.from(event.clipboardData.files).find((file) =>
      file.type.startsWith("image/")
    );

    if (pasted === undefined) {
      return;
    }

    event.preventDefault();
    attachImage(pasted);
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>): void {
    if (!imageUploadEnabled || !event.dataTransfer.types.includes("Files")) {
      return;
    }

    event.preventDefault();

    if (!isInteractionDisabled) {
      setDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>): void {
    if (
      !(event.relatedTarget instanceof Node) ||
      !event.currentTarget.contains(event.relatedTarget)
    ) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLFormElement>): void {
    if (!imageUploadEnabled) {
      return;
    }

    const dropped = event.dataTransfer.files[0];

    if (dropped === undefined) {
      return;
    }

    event.preventDefault();
    attachImage(dropped);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (submissionActiveRef.current || isFinished) {
      return;
    }

    let runInput: RunInput;

    if (image !== null) {
      runInput = {
        kind: "image",
        file: image,
        key: `image:${image.name}:${image.size}:${image.lastModified}`,
      };
    } else {
      const validatedText = validateLiveDemoTextInput(text);

      if (!validatedText.ok) {
        setState({ status: "error", code: validatedText.code });
        return;
      }

      runInput = {
        kind: "text",
        text: validatedText.text,
        key: `text:${validatedText.text}`,
      };
    }

    if (turnstileSiteKey.trim().length === 0) {
      setState({ status: "error", code: "temporarily_unavailable" });
      return;
    }

    trackLiveDemoSubmit();

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    submissionActiveRef.current = true;
    setState({ status: "working", step: "bootstrapping" });

    try {
      const bootstrap = await getBootstrapTokens(runInput.key, runId);
      assertActiveRun(runId, mountedRef, runIdRef);
      setState({ status: "working", step: "verifying_challenge" });

      const challengeToken = await executeTurnstileChallenge(runId);
      assertActiveRun(runId, mountedRef, runIdRef);
      setState({ status: "working", step: "extracting" });

      await requestExtract({
        challengeToken,
        idempotencyToken: bootstrap.idempotencyToken,
        publicToken: bootstrap.publicToken,
        runId,
        input: runInput,
      });

      assertActiveRun(runId, mountedRef, runIdRef);
      trackLiveDemoSuccess();
      setState({ status: "working", step: "loading_draft" });

      const draft = await loadDraft(bootstrap.publicToken, runId);
      assertActiveRun(runId, mountedRef, runIdRef);

      setState(
        draft === null
          ? { status: "review_link", publicToken: bootstrap.publicToken }
          : {
              status: "draft_ready",
              draft,
              publicToken: bootstrap.publicToken,
            }
      );
    } catch (error) {
      if (isIgnorableRunError(error)) {
        return;
      }

      if (mountedRef.current && runIdRef.current === runId) {
        const code = toLiveDemoErrorCode(error, runInput.kind);
        if (code === "rate_limited" || code === "trial_already_used" || code === "demo_busy") {
          setState({ status: "signup", busy: code === "demo_busy" });
        } else {
          setState({
            status: "error",
            code,
            cloudflareCode: error instanceof HomepageDemoTurnstileClientError
              ? error.cloudflareCode
              : undefined,
          });
        }
      }
    } finally {
      if (runIdRef.current === runId) {
        submissionActiveRef.current = false;
      }
    }
  }

  async function getBootstrapTokens(
    key: string,
    runId: number
  ): Promise<BootstrapTokens> {
    const existingTokens = bootstrapTokensRef.current;

    if (existingTokens !== null && existingTokens.key === key) {
      return existingTokens;
    }

    const bootstrap = await requestBootstrap(runId);

    if (
      !isHomepageDemoOpaqueToken(bootstrap.publicToken) ||
      !isHomepageDemoOpaqueToken(bootstrap.idempotencyToken)
    ) {
      throw new HomepageLiveDemoFlowError("temporarily_unavailable");
    }

    const tokens = {
      idempotencyToken: bootstrap.idempotencyToken,
      publicToken: bootstrap.publicToken,
      key,
    } satisfies BootstrapTokens;

    bootstrapTokensRef.current = tokens;

    return tokens;
  }

  async function requestBootstrap(runId: number) {
    const response = await fetchPublic(BOOTSTRAP_API_PATH, "{}", runId);
    const value = await readPublicJson(response, runId);

    if (response.status !== 200) {
      const parsedError = parseHomepageDemoExtractClientResponse(value);
      throw new HomepageLiveDemoFlowError(
        mapPublicResponseCode(parsedError.code)
      );
    }

    return parseHomepageDemoBootstrapClientResponse(value);
  }

  async function requestExtract({
    challengeToken,
    idempotencyToken,
    publicToken,
    runId,
    input,
  }: Readonly<{
    challengeToken: string;
    idempotencyToken: string;
    publicToken: string;
    runId: number;
    input: RunInput;
  }>): Promise<void> {
    let body: string | FormData;

    if (input.kind === "image") {
      body = new FormData();
      body.append("image", input.file);
      body.append("challengeToken", challengeToken);
      body.append("publicToken", publicToken);
      body.append("idempotencyToken", idempotencyToken);
    } else {
      body = JSON.stringify({
        text: input.text,
        challengeToken,
        publicToken,
        idempotencyToken,
      });
    }

    const response = await fetchPublic(EXTRACT_API_PATH, body, runId);
    const parsed = parseHomepageDemoExtractClientResponse(
      await readPublicJson(response, runId)
    );

    if (response.status === 200 && parsed.code === "review_ready") {
      return;
    }

    throw new HomepageLiveDemoFlowError(mapPublicResponseCode(parsed.code));
  }

  async function loadDraft(
    publicToken: string,
    runId: number
  ): Promise<HomepageDemoPublicReviewDraft | null> {
    for (let attempt = 0; attempt < DRAFT_LOAD_ATTEMPTS; attempt += 1) {
      let result: Awaited<ReturnType<typeof parseReviewApiResponse>>;

      try {
        const response = await fetchPublic(
          REVIEW_API_PATH,
          JSON.stringify({ publicToken }),
          runId
        );
        result = await parseReviewApiResponse(response);
      } catch (error) {
        if (isIgnorableRunError(error)) {
          throw error;
        }

        return null;
      }

      assertActiveRun(runId, mountedRef, runIdRef);

      if (result.status === "review_ready") {
        return result.draft;
      }

      if (result.status !== "review_not_ready") {
        return null;
      }

      await wait(DRAFT_LOAD_DELAY_MS);
      assertActiveRun(runId, mountedRef, runIdRef);
    }

    return null;
  }

  async function fetchPublic(
    path: string,
    body: string | FormData,
    runId: number
  ): Promise<Response> {
    assertActiveRun(runId, mountedRef, runIdRef);
    const controller = new AbortController();
    activeControllerRef.current = controller;

    try {
      const response = await fetch(path, {
        method: "POST",
        // A FormData body sets its own multipart boundary header.
        headers: {
          ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
          ...(path === EXTRACT_API_PATH
            ? { "X-Demo-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone }
            : {}),
        },
        body,
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });

      assertActiveRun(runId, mountedRef, runIdRef);

      if (response.redirected) {
        throw new HomepageLiveDemoFlowError("temporarily_unavailable");
      }

      return response;
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    }
  }

  async function readPublicJson(
    response: Response,
    runId: number
  ): Promise<unknown> {
    const value = await readHomepageDemoClientJsonResponse(
      response,
      PUBLIC_RESPONSE_MAX_BYTES
    );

    assertActiveRun(runId, mountedRef, runIdRef);

    return value;
  }

  async function executeTurnstileChallenge(runId: number): Promise<string> {
    assertActiveRun(runId, mountedRef, runIdRef);
    const adapter = await getTurnstileAdapter();
    assertActiveRun(runId, mountedRef, runIdRef);

    if (turnstileExecutionConsumedRef.current) {
      resetTurnstileAdapter(adapter);
      turnstileExecutionConsumedRef.current = false;
    }

    const execution = adapter.execute();
    turnstileExecutionConsumedRef.current = true;

    return await execution;
  }

  async function getTurnstileAdapter(): Promise<HomepageDemoTurnstileAdapter> {
    const existingAdapter = adapterRef.current;

    if (existingAdapter !== null) {
      return existingAdapter;
    }

    const existingPromise = adapterPromiseRef.current;

    if (existingPromise !== null) {
      return await existingPromise;
    }

    const container = turnstileContainerRef.current;

    if (container === null) {
      throw new HomepageLiveDemoFlowError("temporarily_unavailable");
    }

    const adapterPromise = createHomepageDemoTurnstileAdapter({
      siteKey: turnstileSiteKey,
      container,
    });

    adapterPromiseRef.current = adapterPromise;

    try {
      const adapter = await adapterPromise;

      if (!mountedRef.current) {
        adapter.dispose();
        throw new StaleHomepageLiveDemoRunError();
      }

      adapterRef.current = adapter;

      return adapter;
    } finally {
      if (adapterPromiseRef.current === adapterPromise) {
        adapterPromiseRef.current = null;
      }
    }
  }

  async function handleCreateWorkspace(publicToken: string): Promise<void> {
    if (claimState === "preparing") {
      return;
    }

    setClaimState("preparing");
    trackDemoAccountCtaClicked("start_free", ANALYTICS_PAGE_PATH);

    try {
      const response = await fetch(CLAIM_PREPARE_API_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicToken }),
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
      const result = await parseClaimPrepareResponse(response);

      if (result.status === "prepared") {
        window.location.assign(CLAIM_SIGNUP_PATH);
        return;
      }
    } catch {
      // Falls through to the generic message below.
    }

    if (mountedRef.current) {
      setClaimState("failed");
    }
  }

  function openFullReview(publicToken: string): void {
    // The token only ever travels in the URL fragment, which the review page
    // reads and removes; it is never rendered into the DOM as a link. A full
    // document load is intended: the review page reads the fragment on load.
    const destination = new URL(REVIEW_PAGE_PATH, window.location.origin);
    destination.hash = publicToken;
    window.location.assign(destination.href);
  }

  const statusCopy = state.status === "working" ? getWorkingCopy(state.step) : null;
  const errorCopy = state.status === "error" ? getErrorCopy(state.code) : null;

  return (
    <section
      id="homepage-live-demo"
      className={styles.band}
      aria-labelledby="homepage-live-demo-heading"
    >
      <div className={styles.inner}>
        <div className={styles.intro}>
          <span className={styles.badge}>
            <span className={styles.liveDot} aria-hidden="true" />
            Live demo · real AI · no signup
          </span>
          <h2 id="homepage-live-demo-heading" className={styles.heading}>
            Try it now: paste a client message and watch it become a project
          </h2>
          <p className={styles.introText}>
            Use one of the samples or your own text. This is the same AI that
            runs inside Text2Task.
          </p>
        </div>

        <div className={styles.grid}>
          <form
            className={styles.inputCard}
            onSubmit={handleSubmit}
            onPaste={handlePaste}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            noValidate
          >
            <div className={styles.inputHead}>
              <label className={styles.label} htmlFor={textAreaId}>
                1. Client message
              </label>
              <div
                className={styles.samples}
                role="group"
                aria-label="Sample messages"
              >
                {HOMEPAGE_LIVE_DEMO_SAMPLES.map((sample, index) => (
                  <button
                    key={sample.label}
                    type="button"
                    className={styles.sample}
                    aria-pressed={sampleIndex === index}
                    disabled={isInteractionDisabled}
                    onClick={() => handleSamplePick(index)}
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              ref={textAreaRef}
              id={textAreaId}
              data-homepage-live-demo-input=""
              className={styles.textarea}
              value={text}
              onChange={(event) => handleTextChange(event.target.value)}
              aria-describedby={`${helpTextId} ${countTextId}`}
              aria-invalid={isTextError}
              disabled={isInteractionDisabled}
              maxLength={TEXT_INPUT_MAX_CHARACTERS}
              placeholder="Paste a client request here…"
              rows={6}
            />
            <p
              id={countTextId}
              className={
                characterCount > TEXT_INPUT_MAX_CHARACTERS
                  ? styles.counterOverLimit
                  : styles.counter
              }
            >
              {characterCount}/{TEXT_INPUT_MAX_CHARACTERS}
            </p>

            {imageUploadEnabled ? (
              <div className={styles.attach} data-dragging={dragging || undefined}>
                <span className={styles.attachIcon} aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <circle cx="9" cy="9" r="2" />
                    <path d="M21 15l-5-5L5 21" />
                  </svg>
                </span>
                <span className={styles.attachText}>
                  Or drop a <b>screenshot</b> here, or paste it with{" "}
                  <b>Ctrl+V</b>
                </span>
                <label className={styles.attachButton} htmlFor={fileInputId}>
                  Upload screenshot
                  <input
                    id={fileInputId}
                    type="file"
                    accept={IMAGE_TYPES.join(",")}
                    className={styles.fileInput}
                    disabled={isInteractionDisabled}
                    onChange={(event) => {
                      const file = event.target.files?.[0];

                      if (file) {
                        attachImage(file);
                      }

                      event.target.value = "";
                    }}
                  />
                </label>
              </div>
            ) : null}

            {image !== null ? (
              <span className={styles.fileChip}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M21 12l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />
                </svg>
                <bdi dir="auto" className={styles.fileName}>
                  {image.name}
                </bdi>
                <button
                  type="button"
                  className={styles.fileRemove}
                  aria-label={`Remove ${image.name}`}
                  disabled={isInteractionDisabled}
                  onClick={removeImage}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </span>
            ) : null}

            <div ref={turnstileContainerRef} className={styles.challengeMount} />

            {errorCopy !== null ? (
              <div
                ref={alertRef}
                className={styles.error}
                role="alert"
                tabIndex={-1}
              >
                <p className={styles.errorTitle}>{errorCopy.title}</p>
                <p className={styles.errorText}>{errorCopy.body}</p>
                {state.status === "error" && state.cloudflareCode ? (
                  <p className={styles.errorCode}>
                    Error code {state.cloudflareCode}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className={styles.actions}>
              <p id={helpTextId} className={styles.actionHelper}>
                {isFinished
                  ? "This browser has used its free preview."
                  : image !== null
                    ? "Your screenshot will be used for this preview."
                    : imageUploadEnabled
                      ? "Text or a screenshot (PNG, JPG or WebP)"
                      : "Paste from email, WhatsApp, notes or a brief."}
              </p>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={isInteractionDisabled}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
                </svg>
                {isWorking ? "Creating preview..." : "Preview my project"}
              </button>
            </div>
          </form>

          <div
            className={styles.resultCard}
            role="region"
            aria-labelledby={resultHeadingId}
            aria-busy={isWorking}
          >
            <h3 id={resultHeadingId} className={styles.resultHeading}>
              2. Your project draft
            </h3>

            {state.status === "signup" ? (
              <div className={styles.resultMessage} role="status" ref={alertRef} tabIndex={-1}>
                {signedIn ? (
                  <>
                    <p>{state.busy
                      ? "The demo is busy right now. Continue in your workspace."
                      : "You've used the free demo. Continue in your workspace."}</p>
                    <a className={styles.primaryButton} href={WORKSPACE_PATH}>
                      {WORKSPACE_LABEL}
                    </a>
                  </>
                ) : (
                  <>
                    <p>{state.busy
                      ? "The demo is busy right now. Create a free account to continue"
                      : "You've used the free demo. Create a free account to get 30 AI actions."}</p>
                    <a className={styles.primaryButton} href={SIGNUP_PATH}>
                      Create free workspace
                    </a>
                  </>
                )}
              </div>
            ) : state.status === "draft_ready" ? (
              <DraftResult
                draft={state.draft}
                claimState={claimState}
                onCreateWorkspace={() =>
                  void handleCreateWorkspace(state.publicToken)
                }
                onOpenReview={() => openFullReview(state.publicToken)}
              />
            ) : state.status === "review_link" ? (
              <div className={styles.resultMessage} role="status">
                <p>Your preview is ready.</p>
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => openFullReview(state.publicToken)}
                >
                  Open your preview
                </button>
              </div>
            ) : (
              <div className={styles.skeleton} data-working={isWorking || undefined}>
                <span className={styles.skeletonTitle} />
                <span className={styles.skeletonChips}>
                  <span />
                  <span />
                  <span />
                </span>
                <span className={styles.skeletonLine} />
                <span className={styles.skeletonLine} data-width="short" />
                <span className={styles.skeletonLine} />
                {statusCopy !== null ? (
                  <div className={styles.status} role="status" aria-live="polite">
                    <p className={styles.statusTitle}>{statusCopy.title}</p>
                    <p className={styles.statusText}>{statusCopy.body}</p>
                  </div>
                ) : (
                  <p className={styles.skeletonText}>
                    Your draft appears here: tasks, deadline, priority and
                    budget.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function DraftResult({
  draft,
  claimState,
  onCreateWorkspace,
  onOpenReview,
}: Readonly<{
  draft: HomepageDemoPublicReviewDraft;
  claimState: ClaimState;
  onCreateWorkspace: () => void;
  onOpenReview: () => void;
}>) {
  const tasks = [...draft.subtasks].sort((a, b) => a.order - b.order);
  const shownTasks = tasks.slice(0, DRAFT_TASKS_SHOWN);
  const hiddenTaskCount = tasks.length - shownTasks.length;
  const budget = formatBudget(draft);
  const deadline = draftDeadline(draft);

  return (
    <div className={styles.draft}>
      <div className={styles.draftHead}>
        <span className={styles.draftMeta}>
          <span className={styles.draftAi}>Drafted by AI</span>
          <span>Review before saving</span>
        </span>
        <p className={styles.draftTitle}>{draft.title}</p>
        <span className={styles.draftChips}>
          {deadline.label ? (
            <span className={styles.chip} data-tone={deadline.quote ? "warning" : "neutral"}>
              {deadline.task ? "Task due" : "Due"} {deadline.label}{deadline.quote && " · please check"}
            </span>
          ) : null}
          {budget ? (
            <span className={styles.chip} data-tone="neutral">
              Budget {budget}
            </span>
          ) : null}
          {draft.priority ? (
            <span
              className={styles.chip}
              data-tone={draft.priority === "High" ? "danger" : "brand"}
            >
              {draft.priority} priority
            </span>
          ) : null}
        </span>
      </div>
      <ul className={styles.draftTasks} aria-label="Tasks">
        {shownTasks.map((task) => {
          const due = displayDeadline(task);
          return (
            <li key={task.order}>
              <span className={styles.taskBox} aria-hidden="true" />
              <span>
                {task.task}
                {!deadline.task && due.label && (
                  <span className={styles.taskDue + " " + styles.chip} data-tone={due.quote ? "warning" : "neutral"}>
                    Due {due.label}{due.quote && " · please check"}
                  </span>
                )}
              </span>
            </li>
          );
        })}
        {hiddenTaskCount > 0 ? (
          <li className={styles.moreTasks}>+{hiddenTaskCount} more</li>
        ) : null}
      </ul>
      <div className={styles.draftFoot}>
        <span className={styles.draftFootText}>
          Like it? Save it to your own workspace.
        </span>
        <span className={styles.draftActions}>
          <button
            type="button"
            className={styles.textButton}
            onClick={onOpenReview}
          >
            Review and edit
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            data-size="small"
            disabled={claimState === "preparing"}
            onClick={onCreateWorkspace}
          >
            {claimState === "preparing"
              ? "Opening sign up…"
              : "Create free workspace"}
          </button>
        </span>
      </div>
      {claimState === "failed" ? (
        <p className={styles.draftError} role="alert">
          We couldn&apos;t open sign up for this preview. Use “Review and edit”
          to try again.
        </p>
      ) : null}
    </div>
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

function validateLiveDemoTextInput(value: string): ValidatedTextResult {
  if (DISALLOWED_CONTROL_CHARACTER_PATTERN.test(value)) {
    return { ok: false, code: "invalid_text_input" };
  }

  const trimmedValue = value.trim();

  if (!trimmedValue) {
    return { ok: false, code: "invalid_text_input" };
  }

  if (trimmedValue.length > TEXT_INPUT_MAX_CHARACTERS) {
    return { ok: false, code: "request_too_large" };
  }

  if (textEncoder.encode(trimmedValue).length > TEXT_INPUT_MAX_UTF8_BYTES) {
    return { ok: false, code: "request_too_large" };
  }

  return { ok: true, text: trimmedValue };
}

function assertActiveRun(
  runId: number,
  mountedRef: Readonly<{ current: boolean }>,
  runIdRef: Readonly<{ current: number }>
): void {
  if (!mountedRef.current || runIdRef.current !== runId) {
    throw new StaleHomepageLiveDemoRunError();
  }
}

function abortActiveRequest(
  activeControllerRef: MutableRefObject<AbortController | null>
): void {
  activeControllerRef.current?.abort();
  activeControllerRef.current = null;
}

function disposeTurnstileAdapter(
  adapterRef: MutableRefObject<HomepageDemoTurnstileAdapter | null>,
  adapterPromiseRef: MutableRefObject<Promise<HomepageDemoTurnstileAdapter> | null>
): void {
  adapterRef.current?.dispose();
  adapterRef.current = null;
  adapterPromiseRef.current = null;
}

function resetTurnstileAdapter(adapter: HomepageDemoTurnstileAdapter): void {
  try {
    adapter.reset();
  } catch (error) {
    if (error instanceof HomepageDemoTurnstileClientError) {
      throw error;
    }
    throw new HomepageLiveDemoFlowError("temporarily_unavailable");
  }
}

function isIgnorableRunError(error: unknown): boolean {
  return error instanceof StaleHomepageLiveDemoRunError || isAbortError(error);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException || error instanceof Error) &&
    error.name === "AbortError"
  );
}

function toLiveDemoErrorCode(
  error: unknown,
  inputType: LiveDemoInputType
): LiveDemoErrorCode {
  if (error instanceof HomepageLiveDemoFlowError) {
    if (error.code === "request_too_large" && inputType === "image") {
      return "image_too_large";
    }

    return error.code;
  }

  if (error instanceof HomepageDemoTurnstileClientError) {
    switch (error.code) {
      case "challenge_error":
      case "challenge_expired":
      case "challenge_timeout":
      case "execution_failed":
      case "execution_in_progress":
      case "execution_reset":
      case "not_initialized":
        return "challenge_failed";

      case "container_unavailable":
      case "disposed":
      case "render_failed":
      case "script_load_failed":
      case "script_load_timeout":
      case "site_key_missing":
        return "temporarily_unavailable";
    }
  }

  return "temporarily_unavailable";
}

function mapPublicResponseCode(
  code: HomepageDemoExtractPublicResponseCode
): LiveDemoErrorCode {
  switch (code) {
    case "challenge_failed":
    case "invalid_challenge_input":
      return "challenge_failed";

    case "expired":
      return "expired";

    case "invalid_request":
    case "invalid_request_body":
    case "invalid_request_content_type":
    case "invalid_request_origin":
    case "unsupported_request_encoding":
      return "invalid_request";

    case "invalid_text_input":
      return "invalid_text_input";

    case "invalid_image_input":
      return "invalid_image_input";

    case "not_found":
      return "not_found";

    case "processing_conflict":
      return "processing_conflict";

    case "processing_failed":
      return "processing_failed";

    case "processing_cleanup_unavailable":
      return "processing_cleanup_unavailable";

    case "demo_busy":
    case "rate_limited":
      return code;

    case "request_body_too_large":
    case "request_too_large":
      return "request_too_large";

    case "request_conflict":
      return "request_conflict";

    case "trial_already_used":
      return "trial_already_used";

    case "trial_unavailable":
      return "trial_unavailable";

    case "review_ready":
    case "temporarily_unavailable":
    case "timeout":
    case "extraction_failed":
      return "temporarily_unavailable";
  }
}

function getWorkingCopy(step: LiveDemoStep): Readonly<{
  body: string;
  title: string;
}> {
  switch (step) {
    case "bootstrapping":
      return {
        title: "Preparing a private preview",
        body: "This usually takes a moment.",
      };
    case "verifying_challenge":
      return {
        title: "Checking the browser challenge",
        body: "Keep this tab open while the request is verified.",
      };
    case "extracting":
      return {
        title: "Reading the message",
        body: "Finding the tasks, deadline, priority and budget.",
      };
    case "loading_draft":
      return {
        title: "Almost there",
        body: "Laying out your project draft.",
      };
  }
}

function getErrorCopy(code: DemoFailure): Readonly<{
  body: string;
  title: string;
}> {
  switch (code) {
    case "invalid_text_input":
      return {
        title: "Add a valid request",
        body: "Use plain text with at least one visible character.",
      };
    case "request_too_large":
      return {
        title: "Shorten the request",
        body: "Keep the request under 8,000 characters.",
      };
    case "invalid_image_input":
      return {
        title: "We couldn't read that image",
        body: "Use a PNG, JPG or WebP screenshot.",
      };
    case "image_too_large":
      return {
        title: "That screenshot is too large",
        body: "Use an image under 4 MB.",
      };
    case "challenge_failed":
      return {
        title: "Challenge verification failed",
        body: "Please try again to confirm this browser session.",
      };
    case "expired":
      return {
        title: "This demo session expired",
        body: "Refresh the page and start a new demo request.",
      };
    case "not_found":
    case "trial_unavailable":
      return {
        title: "The live demo is unavailable",
        body: "Please try again later.",
      };
    case "invalid_request":
      return {
        title: "The request could not be accepted",
        body: "Refresh the page and try again.",
      };
    case "processing_conflict":
    case "request_conflict":
      return {
        title: "That request is already being handled",
        body: "Please wait a moment, then try again.",
      };
    case "processing_failed":
    case "processing_cleanup_unavailable":
    case "temporarily_unavailable":
      return {
        title: "The demo is temporarily unavailable",
        body: "Please try again in a moment.",
      };
  }
}
