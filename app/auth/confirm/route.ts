import { createHash } from "node:crypto";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";

import { ANALYTICS_CONSENT_COOKIE, ATTRIBUTION_COOKIE, ANONYMOUS_COOKIE } from "@/lib/analytics/request-attribution.server";
import { scheduleSignupAttribution } from "@/lib/analytics/signup-attribution.server";
import {
  HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH,
} from "@/lib/auth/homepage-demo-auth-intent";
import {
  DASHBOARD_DESTINATION, PASSWORD_RESET_DESTINATION, PRO_CHECKOUT_CONTINUATION_DESTINATION,
} from "@/lib/auth/post-auth-destination";
import { clearRecoveryMarker, recoveryKey, setRecoveryMarker } from "@/lib/auth/recovery.server";
import { isProPurchaseIntent, PRO_PURCHASE_INTENT_COOKIE_NAME } from "@/lib/billing/pro-purchase-intent";
import { getAuthOrigin } from "@/lib/http/app-origin.server";
import { localDemoIntent } from "@/lib/homepage-demo/local-claim.server";
import { ensureUser } from "@/lib/supabase/ensureUser";
import { createClient } from "@/lib/supabase/server";
import { allowAttempt, challengeCookie, consumeChallenge, newChallenge, readForm } from "./input.server";
import { landing, protect, signedIn } from "./landing.server";

type Link =
  | { code: string; reset: boolean; hint: string }
  | { token_hash: string; type: "email" | "recovery"; hint: string };

const demoQuery = "intent=" + HOMEPAGE_DEMO_CLAIM_AUTH_INTENT;

function redirect(origin: string, path: string) {
  return protect(NextResponse.redirect(new URL(path, origin), 303));
}

function failure(status: number) {
  return protect(new NextResponse(null, { status }));
}

export function HEAD() {
  return failure(204);
}

export async function GET(request: NextRequest) {
  const { searchParams: params, search, origin } = request.nextUrl;
  if (params.has("v") || params.has("token_hash") || params.has("type") || params.has("redirect_to")) {
    return landing(search === "?v=2" && getAuthOrigin(origin) === origin);
  }

  const appOrigin = getAuthOrigin(origin);
  if (!appOrigin) return failure(503);
  const code = params.get("code");
  const demo = params.getAll("intent").length === 1 && params.get("intent") === HOMEPAGE_DEMO_CLAIM_AUTH_INTENT;
  const next = params.get("next");
  const reset = !demo && next === PASSWORD_RESET_DESTINATION;
  if (!code || code.length > 2048 || params.getAll("code").length !== 1 || params.getAll("next").length > 1) {
    return redirect(appOrigin, reset ? "/login?error=invalid_confirmation_link" :
      "/check-email?error=invalid_link" + (demo ? "&" + demoQuery : ""));
  }
  if (request.headers.has("next-router-prefetch") ||
      /prefetch|prerender/i.test([request.headers.get("purpose"), request.headers.get("sec-purpose")].join(" "))) {
    return HEAD();
  }
  const hint = appOrigin + "/auth/confirm?" + (demo ? demoQuery : "next=" + next);
  return confirm(request, appOrigin, { code, reset, hint });
}

function accountCheck(csrf: string, id: string) {
  return createHash("sha256").update(csrf + ":" + id).digest("base64url");
}

function nextStep(user?: User) {
  const csrf = newChallenge();
  const response = protect(user ? NextResponse.json({
    csrf, account: user.email || "another account", signOut: accountCheck(csrf, user.id),
  }, { status: 409 }) : NextResponse.json({ csrf }));
  challengeCookie(response, csrf);
  return response;
}

// A separate, token-free POST signs out only the account shown to the
// user. Verification always needs a new click and another session check.
async function signOut(csrf: string, expected: string) {
  try {
    const names = new Set<string>();
    const { auth } = await createClient(writes => {
      for (const { name } of writes) names.add(name);
    });
    const { data: { user }, error } = await auth.getUser();
    if (error || !user) return failure(403);
    if (accountCheck(csrf, user.id) !== expected) return nextStep(user);
    const result = await auth.signOut({ scope: "local" });
    if (result.error || !names.size) return failure(503);
    const response = nextStep();
    for (const name of names) response.cookies.delete(name);
    clearRecoveryMarker(response);
    return response;
  } catch {
    return failure(503);
  }
}

export async function POST(request: NextRequest) {
  const { origin, search } = request.nextUrl;
  if (search || request.headers.get("origin") !== origin || getAuthOrigin(origin) !== origin) return failure(403);
  const form = await readForm(request);
  if (!form) return failure(400);
  if (form.has("sign_out")) {
    const csrf = form.get("csrf");
    const expected = form.get("sign_out") ?? "";
    if (form.size !== 2 || !csrf || !/^[\w-]{43}$/.test(expected)) return failure(400);
    if (!consumeChallenge(request, csrf)) return failure(403);
    if (!allowAttempt(request)) return failure(429);
    return signOut(csrf, expected);
  }
  const type = form.get("type");
  const token_hash = form.get("token_hash");
  const hint = form.get("redirect_to") ?? "";
  if ((type !== "email" && type !== "recovery") || !token_hash || !/^[!-~]{1,512}$/.test(token_hash) ||
      hint.length > 1024 || (type === "recovery" && form.has("redirect_to"))) return failure(400);
  if (!consumeChallenge(request, form.get("csrf"))) return failure(403);
  if (!allowAttempt(request)) return failure(429);

  const response = await confirm(request, origin, { token_hash, type, hint });
  if (response.status !== 409) challengeCookie(response);
  return response;
}

// Auth can accept a recovery token labelled "email". Only a fresh provider
// confirmation with a signup send and no subsequent reset is signup evidence.
function isSignup(user: User) {
  const sent = Date.parse(user.confirmation_sent_at ?? "");
  const confirmed = Date.parse(user.email_confirmed_at ?? "");
  return sent <= confirmed && Math.abs(Date.now() - confirmed) < 60000 &&
    (!user.recovery_sent_at || Date.parse(user.recovery_sent_at) < sent);
}

async function confirm(request: NextRequest, origin: string, link: Link) {
  const legacy = "code" in link;
  const recovery = legacy ? link.reset : link.type === "recovery";
  // Compare the once-decoded hint verbatim. URL normalization, additional
  // queries, credentials and even a trailing fragment cannot select a flow.
  const callback = origin + "/auth/confirm?";
  const demo = !recovery && link.hint === callback + demoQuery;
  const retry = demo ? "&" + demoQuery : "";
  const setupFailure = () => redirect(origin, recovery ? "/login?error=recovery_failed" :
    "/login?error=confirmation_failed" + retry);
  if (recovery && !recoveryKey()) return setupFailure();

  try {
    const staged: { name: string; value: string; options: CookieOptions }[] = [];
    const { auth } = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        // auth-js logs thrown transport errors. Keep request details out of
        // its error path even if the underlying transport includes the body.
        global: {
          fetch: async (input, init) => {
            try {
              return await fetch(input, { ...init, cache: "no-store", redirect: "error" });
            } catch {
              return Response.json({ message: "Auth unavailable" }, { status: 503 });
            }
          },
        },
        cookies: {
          getAll: () => request.cookies.getAll(),
          setAll: writes => { staged.push(...writes); },
        },
      }
    );
    const existing = await auth.getUser();
    if (existing.data.user) {
      return legacy ? signedIn(existing.data.user.email || "another account") : nextStep(existing.data.user);
    }
    if (existing.error && existing.error.name !== "AuthSessionMissingError") return setupFailure();

    const { data, error } = legacy
      ? await auth.exchangeCodeForSession(link.code)
      : await auth.verifyOtp({ token_hash: link.token_hash, type: link.type });

    if (error) {
      if (error.status === 429) return failure(429);
      if (!error.status || error.status >= 500) return setupFailure();
      const verifier = legacy && ["pkce_code_verifier_not_found", "bad_code_verifier", "validation_failed"]
        .includes(error.code ?? "");
      const reason = verifier ? "confirmation_failed" : "link_rejected";
      return redirect(origin, recovery ? "/login?error=" + (verifier ? "recovery_verifier" : "recovery_rejected") :
        "/check-email?error=" + reason + retry);
    }

    const session = data.session;
    if (!session?.access_token || !session.refresh_token || !data.user?.id ||
        session.user?.id !== data.user.id || (session.expires_at && session.expires_at * 1000 <= Date.now()) ||
        !staged.some(write => write.value)) return setupFailure();

    const { data: { user }, error: identityError } = await auth.getUser();
    if (identityError || !user?.email || user.id !== data.user.id) return setupFailure();

    // The locked SDK returns the original PKCE verifier's flow suffix with
    // the exchange. A next parameter alone must never mint a recovery marker.
    if (legacy && recovery !== ("redirectType" in data && data.redirectType === "PASSWORD_RECOVERY")) {
      return setupFailure();
    }
    const appUser = await ensureUser({ id: user.id, email: user.email });
    if (appUser.id !== user.id) return setupFailure();

    const pro = link.hint === callback + "next=" + PRO_CHECKOUT_CONTINUATION_DESTINATION &&
      isProPurchaseIntent(request.cookies.get(PRO_PURCHASE_INTENT_COOKIE_NAME)?.value);
    const destination = recovery ? PASSWORD_RESET_DESTINATION :
      demo ? HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH :
      pro ? PRO_CHECKOUT_CONTINUATION_DESTINATION :
      localDemoIntent(request.cookies) ? HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH : DASHBOARD_DESTINATION;

    const response = redirect(origin, destination);
    if (recovery) {
      setRecoveryMarker(response, user.id, session.access_token);
    } else if (isSignup(user)) {
      // Never pass the POST body, raw callback or referrer to analytics.
      const attributionRequest = new NextRequest(origin + "/auth/confirm", {
        headers: {
          "x-vercel-ip-country": request.headers.get("x-vercel-ip-country") ?? "",
        },
      });
      for (const name of [ANALYTICS_CONSENT_COOKIE, ATTRIBUTION_COOKIE, ANONYMOUS_COOKIE]) {
        const cookie = request.cookies.get(name);
        if (cookie) attributionRequest.cookies.set(name, cookie.value);
      }
      scheduleSignupAttribution({ request: attributionRequest, userId: user.id, authFlow: "email_confirmation" });
    }
    for (const { name, value, options } of staged) response.cookies.set(name, value, options);
    return response;
  } catch {
    return setupFailure();
  }
}
