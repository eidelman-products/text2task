"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { rawShareSecretSchema } from "@/lib/share/share-contracts";
import { sharePinHeaderSchema, type ClientProjectProjection, type SharePinHeader } from "@/lib/share/client-share-projection-contracts";
import { Button, Card, Input } from "@/app/components/ui/primitives";
import { ClientProjectView } from "@/app/components/dashboard/tasks/share-link/client-project-view";
import { PublicMessagesSection } from "@/app/components/dashboard/tasks/share-link/public-messages-section";

/*
  Phase 3 -- the public, no-login client state machine for
  /share/[publicId]. The server-rendered shell (page.tsx) hands this
  component nothing but the publicId from the URL path -- no project
  data, no secret. Everything below happens client-side, after mount:

    1. read window.location.hash (never read or forwarded by the server)
    2. validate its shape with the SAME canonical schema the server uses
       (rawShareSecretSchema, lib/share/share-contracts.ts -- no second,
       hand-rolled regex)
    3. scrub it from the visible URL via history.replaceState, before
       any network call
    4. exchange it with the server (POST /api/share/session)
    5. on success, fetch the strict Phase 2D projection
       (GET /api/share/[publicId]/projection) using ONLY the now-set
       HttpOnly session cookie -- never the secret again
    6. render it through the SAME ClientProjectView Phase 2D's owner
       Preview already uses -- no second view component, no second
       visibility system

  The raw secret's only client-side home is `secretRef` (a plain
  useRef, never React state, so it is never re-rendered into the DOM,
  never serialized, never logged) -- and only for as long as a
  PIN-protected link's second exchange call still needs to resend it.
  Cleared on: successful authorization, any terminal error/rate-limit,
  unmount, and publicId change.

  PHASE 7C -- live invalidation / background revalidation. The Phase 7
  audit proved a real gap: this projection was fetched exactly once on
  mount, so an already-open tab could keep showing stale project content
  indefinitely after the owner revoked/disabled the link, it expired,
  its PIN/secret changed, or task/resource mappings changed -- server
  authorization was already correct on the *next* request; nothing made
  that next request happen automatically. Closed below with:

    - a bounded, GET-projection-only revalidation (no WebSockets/SSE,
      no new endpoint): the exact same GET /api/share/[publicId]/projection
      this component already calls, reused via `revalidateProjection`
      below, which wraps `fetchProjection` and adds only the
      "stale-grant fallback" behavior described next to it.
    - triggers: focus/visibilitychange (best-effort, immediate) AND a
      bounded 60s interval, both gated to only run while
      `state.status === "ready"` and the document is actually visible
      -- see the dedicated effect below.
    - the `file_access`/`projection_read`/`comment_submission` rate-limit
      budgets this feature already enforces are the ceiling this
      interval was chosen against: `projection_read` is 120 requests /
      300s (lib/share/share-rate-limit.server.ts). A 60s poll consumes
      at most 5 of those 120 in any given 300s window -- comfortably
      below the budget even stacked with the initial load, any
      focus-triggered extra polls, and normal message-history reads,
      which all share the SAME bucket.
    - a single in-flight ref (`revalidationInFlightRef`) fully serializes
      every revalidation attempt (interval and focus/visibility can never
      overlap each other, and can never overlap the component's own
      initial mount-time fetchProjection call, since the revalidation
      effect below is itself gated on `state.status === "ready"`, which
      is only ever true AFTER that initial fetch has already completed)
      -- this is what "avoid overlapping fetches" and "no stale earlier
      response overwriting a newer one" reduce to here: there is
      structurally never more than one request in flight to race against.

  2026-08-26 -- RETURNING-SESSION PIN RECOVERY, closing a real Production
  gap: an already-authorized browser (valid cookie, no raw secret in
  hand) whose grant went `pin_epoch`-stale because the owner added or
  changed the link's PIN had no recovery path at all -- every cookie-only
  failure (initial load, refresh, or a background revalidation per PHASE
  7C above) fell straight to the terminal "unavailable" state with no way
  back, permanently stranding the browser exactly like the disable/
  re-enable defect the access_epoch/pin_epoch corrective change (Phase 8,
  202608250001) otherwise closed. `POST /api/share/[publicId]/pin`
  already existed server-side for exactly this case but was never called
  from here. Fixed with a SECOND, DELIBERATELY SEPARATE PIN flow:

    - FIRST-TIME flow (unchanged): a raw secret is in hand (`secretRef`
      set from the URL fragment) -> `POST /api/share/session` -> may
      return `pin_required` -> `"pin_required"` state -> `submitPin` ->
      `exchange(secret, pin)`.
    - RETURNING-SESSION recovery flow (new): NO raw secret is ever
      required or read. Any cookie-only authorization failure
      (`fetchProjection`'s failure branch, reached from initial load,
      plain refresh, or `revalidateProjection`'s own fallback) sets
      `{status: "unavailable", canAttemptPinRecovery: true}` -- this
      NEVER asserts a PIN is actually required (the projection endpoint's
      response deliberately stays fully generic; a stale PIN is only one
      of several indistinguishable causes), it only offers a neutral,
      user-initiated "Have a PIN? Enter PIN" action. Choosing it
      (`beginPinRecovery`) enters `"pin_recovery"` -- a state distinct
      from `"pin_required"` even though both render the same visual
      `SharePinForm`, with deliberately different, non-asserting heading
      text. Submitting (`submitPinRecovery` -> `recoverWithPin`) POSTs
      only `{ pin }` to `POST /api/share/[publicId]/pin` -- never
      `/api/share/session`, never a secret. On success, re-fetches the
      projection exactly like every other successful path. A wrong PIN
      keeps the form open, retryable, with no grant mutation (the server
      route itself only ever refreshes the grant after the PIN verifies).
      Any other failure (rotation/`access_epoch` mismatch, disabled,
      revoked, no prior grant for this session, etc.) falls back to the
      SAME generic `"unavailable"` state, recovery option still offered,
      with the underlying cause never revealed -- `access_epoch` staleness
      from a rotated secret remains permanently non-recoverable through
      this path, by the server route's own independent enforcement, not
      by anything this component checks.
*/

// Chosen against the real projection_read policy (120/300s) -- see the
// header comment above for the exact arithmetic. Not a magic number.
// Exported so the test file asserts against the real value in force,
// rather than a separately hardcoded (and driftable) duplicate.
export const REVALIDATION_INTERVAL_MS = 60_000;

type PublicShareState =
  | { status: "loading" }
  // FIRST-TIME fragment/secret exchange flow only (POST /api/share/session).
  // Reached only when a raw secret is in hand (secretRef.current is set).
  | { status: "pin_required"; error: string | null; header: SharePinHeader | null }
  | { status: "ready"; projection: ClientProjectProjection }
  | { status: "rate_limited" }
  // canAttemptPinRecovery is true only when this state was reached via a
  // cookie-only path (no raw secret ever in hand for this attempt) --
  // never asserts a PIN is actually required, only that the neutral
  // recovery action below may be offered. See "Returning-session PIN
  // recovery flow" section below for the full rationale.
  | { status: "unavailable"; canAttemptPinRecovery: boolean }
  // RETURNING-SESSION PIN recovery flow only (POST /api/share/[publicId]/pin).
  // Reached only from the user explicitly choosing the neutral "Enter PIN"
  // action off an "unavailable" state with canAttemptPinRecovery -- never
  // asserted automatically from a 401 alone. Deliberately a SEPARATE status
  // from "pin_required" even though it reuses the same SharePinForm visual
  // component -- see this file's own header comment.
  | { status: "pin_recovery"; error: string | null; header: SharePinHeader | null };

type ExchangeSuccessBody =
  | { ok: true; status: "authorized" }
  | { ok: true; status: "pin_required"; header?: unknown };

type ExchangeErrorBody = { ok: false; code: string; error: string };

type ProjectionSuccessBody = { ok: true; data: ClientProjectProjection };
type ProjectionErrorBody = { ok: false; code: string; error: string };

// Mirrors app/api/share/[publicId]/pin/route.ts's own PinRecoverySuccess/
// PinRecoveryError response types exactly -- kept as a separate local type
// (not imported) matching this file's own existing convention for the
// session-exchange body types above.
type PinRecoverySuccessBody = { ok: true; status: "authorized" };
type PinRecoveryErrorBody = { ok: false; code: string; error: string };

export function ShareView({ publicId }: { publicId: string }) {
  return <PublicShareSession key={publicId} publicId={publicId} />;
}

function PublicShareSession({ publicId }: { publicId: string }) {
  const [state, setState] = useState<PublicShareState>({ status: "loading" });
  const secretRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  const clearSecret = useCallback(() => {
    secretRef.current = null;
  }, []);

  const fetchProjection = useCallback(async () => {
    try {
      const response = await fetch(`/api/share/${encodeURIComponent(publicId)}/projection`, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      });

      if (response.status === 429) {
        if (isMountedRef.current) setState({ status: "rate_limited" });
        return;
      }

      const body = (await safeJson(response)) as
        | ProjectionSuccessBody
        | ProjectionErrorBody
        | null;

      if (response.ok && body && body.ok) {
        if (isMountedRef.current) setState({ status: "ready", projection: body.data });
        return;
      }

      // Cookie-only path (this function never carries a raw secret) --
      // the neutral PIN-recovery action may be offered. This is the exact
      // fix for the returning-session PIN-staleness defect: previously
      // this branch offered no path back for a browser whose grant went
      // stale only because the owner added/changed the link's PIN.
      if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: true });
    } catch {
      if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: true });
    }
  }, [publicId]);

  const exchange = useCallback(
    async (secret: string, pin?: string) => {
      try {
        const response = await fetch("/api/share/session", {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
          credentials: "same-origin",
          cache: "no-store",
          body: JSON.stringify(pin === undefined ? { publicId, secret } : { publicId, secret, pin }),
        });

        if (response.status === 429) {
          clearSecret();
          if (isMountedRef.current) setState({ status: "rate_limited" });
          return;
        }

        const body = (await safeJson(response)) as
          | ExchangeSuccessBody
          | ExchangeErrorBody
          | null;

        if (response.ok && body && body.ok && body.status === "authorized") {
          clearSecret();
          await fetchProjection();
          return;
        }

        if (response.ok && body && body.ok && body.status === "pin_required") {
          const header = sharePinHeaderSchema.safeParse(body.header);
          if (isMountedRef.current) setState({ status: "pin_required", error: null, header: header.success ? header.data : null });
          return;
        }

        if (response.status === 401 && body && !body.ok && body.code === "PIN_INCORRECT") {
          // Wrong PIN: keep the secret ref intact so the user can retry
          // without reopening the original link -- this is the one
          // non-terminal failure case.
          if (isMountedRef.current) {
            setState((current) => current.status === "pin_required"
              ? { ...current, error: "Incorrect PIN. Please try again." }
              : { status: "pin_required", error: "Incorrect PIN. Please try again.", header: null });
          }
          return;
        }

        // This failure originated from a raw-secret-bearing exchange
        // attempt, not a cookie-only load -- the returning-session PIN
        // recovery action is deliberately NOT offered here, keeping the
        // two flows distinct (a fresh, still-unproven secret exchange
        // failing tells us nothing about whether a stale PIN grant even
        // exists for this browser).
        clearSecret();
        if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: false });
      } catch {
        clearSecret();
        if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: false });
      }
    },
    [publicId, fetchProjection, clearSecret]
  );

  useEffect(() => {
    isMountedRef.current = true;
    let active = true;
    // A cancelled mount must not consume the URL fragment before the
    // active session gets to scrub and exchange it.
    void Promise.resolve().then(() => {
      if (!active) return;
      const rawHash = window.location.hash;
      if (rawHash.length <= 1) {
        // Use the same session-authorized projection path for every clean URL.
        void fetchProjection();
        return;
      }

      const candidate = rawHash.slice(1);
      // Scrub before any network call and preserve the current history entry.
      const cleanUrl = new URL(window.location.href);
      cleanUrl.hash = "";
      window.history.replaceState(null, "", cleanUrl.pathname + cleanUrl.search);

      const parsed = rawShareSecretSchema.safeParse(candidate);
      if (!parsed.success) {
        // No secret was accepted, so the neutral PIN recovery flow may be offered.
        setState({ status: "unavailable", canAttemptPinRecovery: true });
        return;
      }

      secretRef.current = parsed.data;
      void exchange(parsed.data);
    });

    return () => {
      active = false;
      isMountedRef.current = false;
      clearSecret();
    };
  }, [clearSecret, exchange, fetchProjection]);

  const submitPin = useCallback(
    async (pin: string) => {
      const secret = secretRef.current;
      if (!secret) {
        setState({ status: "unavailable", canAttemptPinRecovery: false });
        return;
      }
      await exchange(secret, pin);
    },
    [exchange]
  );

  // ---------------------------------------------------------------------
  // RETURNING-SESSION PIN recovery flow (POST /api/share/[publicId]/pin).
  // Deliberately separate from `exchange`/`submitPin` above: never reads
  // or requires `secretRef.current`, never calls POST /api/share/session,
  // and is reachable ONLY via the user's own explicit choice off a
  // generic "unavailable" state's neutral recovery action -- never
  // triggered automatically from a 401 alone (see this file's own header
  // comment and PublicShareState's own doc comments for the full
  // rationale: the projection endpoint's generic denial must remain
  // uninformative, so this flow is offered speculatively rather than
  // asserted as necessary).
  // ---------------------------------------------------------------------

  const beginPinRecovery = useCallback(() => {
    if (!isMountedRef.current) return;
    setState({ status: "pin_recovery", error: null, header: null });
    void fetch(`/api/share/${encodeURIComponent(publicId)}/pin`, {
      credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
    }).then(async (response) => {
      if (!response.ok) return;
      const body = await safeJson(response);
      const header = sharePinHeaderSchema.safeParse(
        body && typeof body === "object" && "ok" in body && body.ok === true && "header" in body ? body.header : null
      );
      if (header.success && isMountedRef.current) {
        setState((current) => current.status === "pin_recovery" ? { ...current, header: header.data } : current);
      }
    }).catch(() => undefined);
  }, [publicId]);

  const recoverWithPin = useCallback(
    async (pin: string) => {
      try {
        const response = await fetch(`/api/share/${encodeURIComponent(publicId)}/pin`, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
          credentials: "same-origin",
          cache: "no-store",
          body: JSON.stringify({ pin }),
        });

        if (response.status === 429) {
          if (isMountedRef.current) setState({ status: "rate_limited" });
          return;
        }

        const body = (await safeJson(response)) as
          | PinRecoverySuccessBody
          | PinRecoveryErrorBody
          | null;

        if (response.ok && body && body.ok && body.status === "authorized") {
          // No raw secret was ever involved -- re-fetch the same cookie-
          // authorized projection every other successful path uses. If
          // this somehow still fails (defense in depth only -- the /pin
          // route only reports success after genuinely refreshing the
          // grant), fetchProjection's own failure branch already falls
          // back to the correct generic-plus-recovery state.
          await fetchProjection();
          return;
        }

        if (response.status === 401 && body && !body.ok && body.code === "PIN_INCORRECT") {
          // Wrong PIN: stay in the recovery form, retryable -- no grant
          // mutation ever occurs on this path (the server route only
          // calls ensureCurrentGrant after the PIN verifies correctly).
          if (isMountedRef.current) {
            setState((current) => current.status === "pin_recovery"
              ? { ...current, error: "Incorrect PIN. Please try again." }
              : current);
          }
          return;
        }

        // Every other outcome (rotation/access_epoch mismatch, disabled,
        // revoked, no prior grant for this session, malformed request,
        // etc.) collapses into the SAME generic unavailable state the
        // projection endpoint itself would produce -- this route's own
        // response never reveals which. The recovery action is still
        // offered again (showing/hiding it here would itself leak
        // information the whole design otherwise withholds).
        if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: true });
      } catch {
        if (isMountedRef.current) setState({ status: "unavailable", canAttemptPinRecovery: true });
      }
    },
    [publicId, fetchProjection]
  );

  // Phase 7C -- serializes every background revalidation attempt (see
  // this file's own header comment for the full race-safety argument).
  const revalidationInFlightRef = useRef(false);

  const revalidateProjection = useCallback(async () => {
    if (revalidationInFlightRef.current) return;
    revalidationInFlightRef.current = true;

    try {
      const response = await fetch(`/api/share/${encodeURIComponent(publicId)}/projection`, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      });

      if (response.status === 429) {
        // A single background poll getting rate-limited is not itself an
        // access-loss signal -- skip this cycle silently, keep showing
        // the last-known-good projection, and let the next scheduled/
        // focus-triggered attempt retry naturally. Never disrupts the
        // current view for this.
        return;
      }

      const body = (await safeJson(response)) as
        | ProjectionSuccessBody
        | ProjectionErrorBody
        | null;

      if (response.ok && body && body.ok) {
        // Preserve normal UI stability: only replace the projection if
        // still genuinely "ready" (never resurrect a view the user has
        // since navigated away from via some other transition) -- and
        // only ever replace the whole projection object wholesale, never
        // merge/patch, so a mapping/title/status/resource/task change is
        // reflected exactly as the authoritative server now reports it,
        // with no separate cache layer of any kind.
        if (isMountedRef.current) {
          setState((current) =>
            current.status === "ready" ? { status: "ready", projection: body.data } : current
          );
        }
        return;
      }

      // Access is no longer valid (revoked/disabled/expired/PIN-changed/
      // rotated/stale-configuration-version -- the projection route
      // itself does not, and by design must not, distinguish which). The
      // raw secret is intentionally never retained past its first use
      // (see exchange() above, and this file's own header comment) -- so
      // a background revalidation structurally cannot silently re-exchange
      // with a PIN even if one is now required. The only safe,
      // already-existing recourse is exactly the same plain, cookie-only
      // fetchProjection() a returning visitor's own page load already
      // uses: one more attempt, no loop, no secret involved. If that also
      // fails, fetchProjection() itself falls back to the generic
      // "unavailable" state -- which now ALSO offers the same neutral,
      // user-initiated PIN-recovery action a page refresh would (see
      // "Returning-session PIN recovery flow" below) -- dropping the
      // stale projection and unmounting PublicMessagesSection (see the
      // render switch below) exactly as before. Still no automatic
      // PIN-required disclosure and no unattended grant mutation of any
      // kind -- recovery here always requires the user's own action.
      await fetchProjection();
    } catch {
      // Network hiccup during a background poll -- do not disrupt the
      // current view; the next attempt will retry naturally.
    } finally {
      revalidationInFlightRef.current = false;
    }
  }, [publicId, fetchProjection]);

  // Phase 7C -- focus/visibility (best-effort, immediate) and a bounded
  // interval, both gated to "ready" and to the document actually being
  // visible. This effect's own cleanup (listener removal + clearInterval)
  // runs on every dependency change, including the transition OUT of
  // "ready" (e.g. after a failed revalidation, or a normal unmount) --
  // so there is no separate teardown path to keep in sync, and no timer
  // can ever outlive either this effect's own scope or the component.
  useEffect(() => {
    if (state.status !== "ready") return;

    function handleFocusOrVisibility() {
      if (document.visibilityState === "visible") {
        void revalidateProjection();
      }
    }

    document.addEventListener("visibilitychange", handleFocusOrVisibility);
    window.addEventListener("focus", handleFocusOrVisibility);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void revalidateProjection();
      }
    }, REVALIDATION_INTERVAL_MS);

    return () => {
      document.removeEventListener("visibilitychange", handleFocusOrVisibility);
      window.removeEventListener("focus", handleFocusOrVisibility);
      window.clearInterval(intervalId);
    };
  }, [state.status, revalidateProjection]);

  return (
    <ShareViewBody
      state={state}
      onSubmitPin={submitPin}
      onBeginPinRecovery={beginPinRecovery}
      onSubmitPinRecovery={recoverWithPin}
      publicId={publicId}
    />
  );
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function ShareViewBody({
  state,
  onSubmitPin,
  onBeginPinRecovery,
  onSubmitPinRecovery,
  publicId,
}: {
  state: PublicShareState;
  onSubmitPin: (pin: string) => Promise<void>;
  onBeginPinRecovery: () => void;
  onSubmitPinRecovery: (pin: string) => Promise<void>;
  publicId: string;
}) {
  switch (state.status) {
    case "loading":
      return <ShareViewMessage title="Loading shared project…" liveRole="status" />;
    case "pin_required":
      return (
        <SharePinForm
          heading="This project is PIN protected."
          header={state.header}
          error={state.error}
          onSubmit={onSubmitPin}
        />
      );
    case "pin_recovery":
      // Deliberately NEUTRAL heading -- unlike "pin_required" above, this
      // state was never confirmed by the server as PIN-required; the user
      // chose this action themselves off a generic denial (see this
      // file's own header comment). Must not assert the link definitely
      // has a PIN.
      return (
        <SharePinForm
          heading="Enter PIN to continue."
          header={state.header}
          error={state.error}
          onSubmit={onSubmitPinRecovery}
        />
      );
    case "ready":
      return (
          <ClientProjectView projection={state.projection} publicId={publicId}>
            <PublicMessagesSection
              publicId={publicId}
              commentsEnabled={state.projection.commentsEnabled}
              contentDirection={state.projection.contentDirection}
            />
          </ClientProjectView>
      );
    case "rate_limited":
      return (
        <ShareViewMessage title="Please wait a moment and try again." liveRole="alert" />
      );
    case "unavailable":
      return (
        <ShareViewMessage title="This shared project view is not available." liveRole="alert">
          {state.canAttemptPinRecovery ? (
            <Button variant="text" onClick={onBeginPinRecovery} className="tt-pin-recovery-link">
              Have a PIN? Enter PIN
            </Button>
          ) : null}
        </ShareViewMessage>
      );
  }
}

// Phase 7D accessibility hardening -- every top-level page state now
// carries exactly one heading (previously none of these states had any
// heading element at all), and a state that changes without a user
// action carries the matching live-region role so assistive tech
// announces the transition without requiring focus to move: "status"
// (polite) for ordinary loading/progress, "alert" (assertive) only for
// an outcome that actually stops the flow (rate-limited/unavailable).
// Deliberately NOT applied to "ready" -- ClientProjectView's own real
// content (including its own <h1>) takes over at that point, and the
// 60s background revalidation success path intentionally does not
// re-announce anything (see share-view.client.tsx's own header comment
// on why a no-op refresh must stay silent).
function ShareViewMessage({
  title,
  liveRole,
  children,
}: {
  title: string;
  liveRole?: "status" | "alert";
  children?: ReactNode;
}) {
  return (
    <div
      style={containerStyle}
      dir="auto"
      role={liveRole}
      aria-live={liveRole ? (liveRole === "alert" ? "assertive" : "polite") : undefined}
    >
      <div style={{ display: "grid", gap: 16, justifyItems: "center" }}>
        <h1 style={messageStyle}>{title}</h1>
        {children}
      </div>
    </div>
  );
}

function SharePinForm({
  heading,
  header,
  error,
  onSubmit,
}: {
  heading: string;
  header: SharePinHeader | null;
  error: string | null;
  onSubmit: (pin: string) => Promise<void>;
}) {
  const [pin, setPin] = useState("");
  const [checking, setChecking] = useState(false);
  const inFlight = useRef(false);

  return (
    <div className="tt-client-share" style={containerStyle}>
      <Card className="tt-share-pin-card">
        <header className="tt-share-pin-heading">
          <span className="tt-share-pin-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75">
              <rect x="5" y="10" width="14" height="11" rx="2" />
              <path d="M8 10V7a4 4 0 1 1 8 0v3" strokeLinecap="round" />
            </svg>
          </span>
          {header?.ownerDisplayName && <p className="tt-client-share-owner" dir="auto">{header.ownerDisplayName}</p>}
          <h1 className="tt-heading tt-page-heading" dir="auto">{header?.title || heading}</h1>
          {header?.title && <p>{heading}</p>}
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (pin.length < 4 || inFlight.current) return;
            inFlight.current = true;
            setChecking(true);
            setPin("");
            void onSubmit(pin).finally(() => {
              inFlight.current = false;
              setChecking(false);
            });
          }}
          className="tt-share-pin-form"
        >
          <Input
            label="PIN"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            dir="ltr"
            value={pin}
            readOnly={checking}
            onChange={(event) => setPin(event.target.value.replace(/[^0-9]/g, ""))}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "share-pin-error" : undefined}
          />
          {error ? <p id="share-pin-error" role="alert" className="tt-field-error">{error}</p> : null}
          <Button type="submit" loading={checking} disabled={pin.length < 4}>
            {checking ? "Checking PIN…" : "Continue"}
          </Button>
          {checking && <span className="sr-only" role="status">Checking PIN…</span>}
        </form>
      </Card>
    </div>
  );
}

const containerStyle: CSSProperties = {
  minHeight: "100vh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 24,
  fontFamily:
    "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  background: "#f8fafc",
};

const messageStyle: CSSProperties = {
  margin: 0,
  fontSize: 16,
  fontWeight: 400,
  color: "#334155",
  textAlign: "center",
};
