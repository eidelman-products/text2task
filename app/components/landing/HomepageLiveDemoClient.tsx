"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";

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
import {
  trackLiveDemoExampleClick,
  trackLiveDemoSubmit,
  trackLiveDemoSuccess,
} from "@/lib/analytics/events";

export type HomepageLiveDemoClientProps = Readonly<{
  turnstileSiteKey: string;
}>;

const BOOTSTRAP_API_PATH = "/api/homepage-demo/bootstrap";
const EXTRACT_API_PATH = "/api/homepage-demo/extract";
const REVIEW_PAGE_PATH = "/homepage-demo/review";
const REVIEW_PENDING_PAGE_TITLE = "Preparing your Text2Task preview";
const PUBLIC_RESPONSE_MAX_BYTES = 16 * 1024;
const TEXT_INPUT_MAX_CHARACTERS = 8000;
const TEXT_INPUT_MAX_UTF8_BYTES = TEXT_INPUT_MAX_CHARACTERS * 4;
const DISALLOWED_CONTROL_CHARACTER_PATTERN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u;
const HOMEPAGE_LIVE_DEMO_EXAMPLES = [
  "Hi, can you build a simple homepage for my bookkeeping studio? I need sections for services, pricing, testimonials, and a contact form. Please send the first version by Friday. Budget is around $900.",
  "Can you revise the brochure design for Greenline Cafe? The logo feels too small, the menu page needs cleaner spacing, and the weekend offer should stand out. We need final files by Tuesday morning.",
  "Please plan next week's Instagram posts for our dog grooming salon. Include three service posts, one customer story, and one reminder about Saturday appointments. Keep it friendly and schedule everything before Thursday.",
  "Following up on the office move project: please confirm the vendor list, book the movers, prepare a checklist for staff, and send me the timeline today. The move date is August 14 and this is high priority.",
  "A client wants a landing page for a new coaching offer. They need headline options, a signup section, FAQ copy, and a first draft by next Wednesday. Budget is $1,500 and the contact is Maya from Northstar Coaching.",
  "Can you package the final logo files for the photographer client, write a short delivery note, and include PNG, SVG, and social profile versions? They asked to receive everything before 5 PM tomorrow.",
] as const;

type LiveDemoStep = "bootstrapping" | "verifying_challenge" | "extracting" | "opening_review";

type LiveDemoState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "working"; step: LiveDemoStep }>
  | Readonly<{ status: "review_opened"; reviewUrl: string }>
  | Readonly<{ status: "error"; code: LiveDemoErrorCode }>;

type LiveDemoErrorCode =
  | "challenge_failed"
  | "expired"
  | "invalid_request"
  | "invalid_text_input"
  | "not_found"
  | "processing_conflict"
  | "processing_failed"
  | "processing_cleanup_unavailable"
  | "rate_limited"
  | "request_conflict"
  | "request_too_large"
  | "temporarily_unavailable"
  | "trial_already_used"
  | "trial_unavailable";

type ValidatedTextResult =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; code: Extract<LiveDemoErrorCode, "invalid_text_input" | "request_too_large"> }>;

type BootstrapTokens = Readonly<{
  idempotencyToken: string;
  publicToken: string;
  text: string;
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
}: HomepageLiveDemoClientProps) {
  const textAreaId = useId();
  const helpTextId = useId();
  const countTextId = useId();
  const statusTextId = useId();
  const [text, setText] = useState<string>(
    HOMEPAGE_LIVE_DEMO_EXAMPLES[0]
  );
  const [exampleIndex, setExampleIndex] = useState(0);
  const [state, setState] = useState<LiveDemoState>({ status: "idle" });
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
  const isReviewOpened = state.status === "review_opened";
  const isInteractionDisabled = isWorking || isReviewOpened;
  const isTextError =
    state.status === "error" &&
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
    if (state.status !== "error") {
      return;
    }

    if (isTextError) {
      textAreaRef.current?.focus();
      return;
    }

    alertRef.current?.focus();
  }, [isTextError, state.status]);

  function handleTextChange(value: string): void {
    setText(value);
    bootstrapTokensRef.current = null;

    if (state.status === "error") {
      setState({ status: "idle" });
    }
  }

  function handleAnotherExample(): void {
    if (isInteractionDisabled) {
      return;
    }

    const nextExampleIndex =
      (exampleIndex + 1) % HOMEPAGE_LIVE_DEMO_EXAMPLES.length;

    trackLiveDemoExampleClick();
    setExampleIndex(nextExampleIndex);
    setText(
      HOMEPAGE_LIVE_DEMO_EXAMPLES[nextExampleIndex] ??
        HOMEPAGE_LIVE_DEMO_EXAMPLES[0]
    );
    textAreaRef.current?.focus({ preventScroll: true });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (submissionActiveRef.current) {
      return;
    }

    const validatedText = validateLiveDemoTextInput(text);

    if (!validatedText.ok) {
      setState({ status: "error", code: validatedText.code });
      return;
    }

    if (turnstileSiteKey.trim().length === 0) {
      setState({ status: "error", code: "temporarily_unavailable" });
      return;
    }

    const pendingReviewWindow = openPendingReviewWindow();

    trackLiveDemoSubmit();

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    submissionActiveRef.current = true;
    setState({ status: "working", step: "bootstrapping" });

    try {
      const bootstrap = await getBootstrapTokens(validatedText.text, runId);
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
        text: validatedText.text,
      });

      assertActiveRun(runId, mountedRef, runIdRef);
      const reviewUrl = createReviewUrl(bootstrap.publicToken);

      setState({ status: "working", step: "opening_review" });
      trackLiveDemoSuccess();
      const openedInReviewWindow = navigateToReview(
        reviewUrl,
        pendingReviewWindow
      );

      if (
        openedInReviewWindow &&
        mountedRef.current &&
        runIdRef.current === runId
      ) {
        setState({ status: "review_opened", reviewUrl });
      }
    } catch (error) {
      closePendingReviewWindow(pendingReviewWindow);

      if (isIgnorableRunError(error)) {
        return;
      }

      if (mountedRef.current && runIdRef.current === runId) {
        setState({ status: "error", code: toLiveDemoErrorCode(error) });
      }
    } finally {
      if (runIdRef.current === runId) {
        submissionActiveRef.current = false;
      }
    }
  }

  async function getBootstrapTokens(
    validatedText: string,
    runId: number
  ): Promise<BootstrapTokens> {
    const existingTokens = bootstrapTokensRef.current;

    if (existingTokens !== null && existingTokens.text === validatedText) {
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
      text: validatedText,
    } satisfies BootstrapTokens;

    bootstrapTokensRef.current = tokens;

    return tokens;
  }

  async function requestBootstrap(runId: number) {
    const response = await fetchJson(BOOTSTRAP_API_PATH, "{}", runId);
    const value = response.value;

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
    text: requestText,
  }: Readonly<{
    challengeToken: string;
    idempotencyToken: string;
    publicToken: string;
    runId: number;
    text: string;
  }>): Promise<void> {
    const response = await fetchJson(
      EXTRACT_API_PATH,
      JSON.stringify({
        text: requestText,
        challengeToken,
        publicToken,
        idempotencyToken,
      }),
      runId
    );
    const parsed = parseHomepageDemoExtractClientResponse(response.value);

    if (response.status === 200 && parsed.code === "review_ready") {
      return;
    }

    throw new HomepageLiveDemoFlowError(mapPublicResponseCode(parsed.code));
  }

  async function fetchJson(
    path: string,
    body: string,
    runId: number
  ): Promise<Readonly<{ status: number; value: unknown }>> {
    assertActiveRun(runId, mountedRef, runIdRef);
    const controller = new AbortController();
    activeControllerRef.current = controller;

    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

      const value = await readHomepageDemoClientJsonResponse(
        response,
        PUBLIC_RESPONSE_MAX_BYTES
      );

      assertActiveRun(runId, mountedRef, runIdRef);

      return {
        status: response.status,
        value,
      };
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    }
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

  const statusCopy =
    state.status === "working"
      ? getWorkingCopy(state.step)
      : null;
  const reviewOpenedCopy =
    state.status === "review_opened" ? getReviewOpenedCopy() : null;
  const errorCopy = state.status === "error" ? getErrorCopy(state.code) : null;

  return (
    <section
      id="homepage-live-demo"
      className={styles.shell}
      aria-labelledby="homepage-live-demo-heading"
    >
      <div className={styles.card}>
        <div className={styles.intro}>
          <span className={styles.badge}>Live demo · no signup</span>
          <h2 id="homepage-live-demo-heading" className={styles.heading}>
            Paste a real client message and see the project it becomes
          </h2>
          <p className={styles.introText}>
            Use the sample or your own text. You&apos;ll see the draft with
            tasks, deadline, priority and budget.
          </p>
        </div>

        <div className={styles.container}>
          <form className={styles.composer} onSubmit={handleSubmit} noValidate>
            <div className={styles.inputSurface}>
              <div className={styles.inputToolbar}>
                <label className={styles.label} htmlFor={textAreaId}>
                  Client message
                </label>
                <button
                  type="button"
                  className={styles.anotherExampleButton}
                  disabled={isInteractionDisabled}
                  onClick={handleAnotherExample}
                >
                  Try another example
                </button>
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
                rows={7}
              />
              <div className={styles.fieldMeta}>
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
              </div>
  
              <div ref={turnstileContainerRef} className={styles.challengeMount} />
  
              {statusCopy !== null ? (
                <div
                  id={statusTextId}
                  className={styles.status}
                  role="status"
                  aria-live="polite"
                >
                  <p className={styles.statusTitle}>{statusCopy.title}</p>
                  <p className={styles.statusText}>{statusCopy.body}</p>
                </div>
              ) : null}
  
              {reviewOpenedCopy !== null ? (
                <div
                  id={statusTextId}
                  className={styles.status}
                  role="status"
                  aria-live="polite"
                >
                  <p className={styles.statusTitle}>{reviewOpenedCopy.title}</p>
                  <p className={styles.statusText}>{reviewOpenedCopy.body}</p>
                </div>
              ) : null}
  
              {errorCopy !== null ? (
                <div
                  ref={alertRef}
                  className={styles.error}
                  role="alert"
                  tabIndex={-1}
                >
                  <p className={styles.errorTitle}>{errorCopy.title}</p>
                  <p className={styles.errorText}>{errorCopy.body}</p>
                </div>
              ) : null}
  
              <div className={styles.actions}>
                <p id={helpTextId} className={styles.actionHelper}>
                  {isReviewOpened
                    ? "This browser session has used its temporary preview."
                    : "Paste from email, WhatsApp, notes, or a project brief."}
                </p>
                {state.status === "review_opened" ? (
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={() => openExistingReview(state.reviewUrl)}
                  >
                    Open preview again
                  </button>
                ) : (
                  <button
                    type="submit"
                    className={styles.primaryButton}
                    disabled={isInteractionDisabled}
                  >
                    {isWorking ? "Creating preview..." : "Preview my project"}
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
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

function openPendingReviewWindow(): Window | null {
  try {
    const pendingReviewWindow = window.open("about:blank", "_blank");

    if (pendingReviewWindow === null) {
      return null;
    }

    try {
      pendingReviewWindow.opener = null;
    } catch {
      // Some browsers expose a read-only opener; the review URL is same-origin.
    }

    try {
      pendingReviewWindow.document.open();
      pendingReviewWindow.document.write(getPendingReviewDocumentHtml());
      pendingReviewWindow.document.close();
    } catch {
      // A blocked or restricted temporary tab should not block the demo flow.
    }

    return pendingReviewWindow;
  } catch {
    return null;
  }
}

function closePendingReviewWindow(pendingReviewWindow: Window | null): void {
  if (pendingReviewWindow === null) {
    return;
  }

  try {
    pendingReviewWindow.close();
  } catch {
    // Ignore browser-specific restrictions while preserving the landing error UI.
  }
}

function createReviewUrl(publicToken: string): string {
  return `${REVIEW_PAGE_PATH}#${publicToken}`;
}

function openExistingReview(reviewUrl: string): void {
  try {
    const reviewWindow = window.open(reviewUrl, "_blank");

    if (reviewWindow !== null) {
      try {
        reviewWindow.opener = null;
      } catch {
        // Some browsers expose a read-only opener; the review URL is same-origin.
      }

      return;
    }
  } catch {
    // Fall back below so a blocked popup does not strand the existing preview.
  }

  window.location.assign(reviewUrl);
}

function navigateToReview(
  reviewUrl: string,
  pendingReviewWindow: Window | null
): boolean {
  if (pendingReviewWindow !== null) {
    try {
      pendingReviewWindow.location.replace(reviewUrl);
      return true;
    } catch {
      closePendingReviewWindow(pendingReviewWindow);
    }
  }

  window.location.assign(reviewUrl);
  return false;
}

function getPendingReviewDocumentHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <title>${REVIEW_PENDING_PAGE_TITLE}</title>
  <style>
    :root { color-scheme: light; font-family: Arial, sans-serif; }
    body {
      align-items: center;
      background: #f8fafc;
      color: #0f172a;
      display: flex;
      justify-content: center;
      margin: 0;
      min-height: 100vh;
    }
    main {
      max-width: 28rem;
      padding: 2rem;
      text-align: center;
    }
    h1 {
      font-size: 1.25rem;
      font-weight: 700;
      line-height: 1.4;
      margin: 0 0 0.5rem;
    }
    p {
      color: #475569;
      font-size: 0.95rem;
      line-height: 1.6;
      margin: 0;
    }
  </style>
</head>
<body>
  <main>
    <h1>Preparing your preview</h1>
    <p>This tab will update automatically when your project preview is ready.</p>
  </main>
</body>
</html>`;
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
  } catch {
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

function toLiveDemoErrorCode(error: unknown): LiveDemoErrorCode {
  if (error instanceof HomepageLiveDemoFlowError) {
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

    case "not_found":
      return "not_found";

    case "processing_conflict":
      return "processing_conflict";

    case "processing_failed":
      return "processing_failed";

    case "processing_cleanup_unavailable":
      return "processing_cleanup_unavailable";

    case "rate_limited":
      return "rate_limited";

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
        title: "Creating your project preview",
        body: "The review page will open when it is ready.",
      };
    case "opening_review":
      return {
        title: "Opening the review",
        body: "Your temporary preview is ready.",
      };
  }
}

function getReviewOpenedCopy(): Readonly<{
  body: string;
  title: string;
}> {
  return {
    title: "Preview opened in a new tab",
    body: "Your temporary preview is ready.",
  };
}

function getErrorCopy(code: LiveDemoErrorCode): Readonly<{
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
    case "challenge_failed":
      return {
        title: "Challenge verification failed",
        body: "Please try again to confirm this browser session.",
      };
    case "rate_limited":
      return {
        title: "Too many attempts",
        body: "Please wait a bit before trying the live demo again.",
      };
    case "expired":
      return {
        title: "This demo session expired",
        body: "Refresh the page and start a new demo request.",
      };
    case "trial_already_used":
      return {
        title: "This demo was already used",
        body: "For privacy, each browser session can open one temporary review.",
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
