import { getAuthOrigin } from "@/lib/http/app-origin.server";
import { rememberConfirmationEmail } from "@/lib/auth/confirmation-email.server";
import { localDemoIntent } from "@/lib/homepage-demo/local-claim.server";
import { NextRequest, NextResponse } from "next/server";
import {
  buildEmailConfirmationRedirect,
  getDestinationForProPurchaseIntent,
} from "@/lib/auth/post-auth-destination";
import {
  HOMEPAGE_DEMO_CLAIM_AUTH_INTENT,
  HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH,
  parseHomepageDemoClaimAuthIntent,
} from "@/lib/auth/homepage-demo-auth-intent";
import {
  isProPurchaseIntent,
  PRO_PURCHASE_INTENT_COOKIE_NAME,
} from "@/lib/billing/pro-purchase-intent";
import {
  scheduleEmailSignupAttributionCapture,
  scheduleSignupAttribution,
} from "@/lib/analytics/signup-attribution.server";
import { createClient } from "@/lib/supabase/server";
import { ensureUser } from "@/lib/supabase/ensureUser";

type SignupRequestBody = Readonly<{
  email: unknown;
  password: unknown;
  intent?: unknown;
}>;

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSignupRequestBody(value: unknown): SignupRequestBody | null {
  if (!isJsonRecord(value)) {
    return null;
  }

  return {
    email: value.email,
    password: value.password,
    intent: value.intent,
  };
}

function buildHomepageDemoClaimEmailConfirmationRedirect(origin: string) {
  const redirectUrl = new URL("/auth/confirm", origin);
  redirectUrl.searchParams.set("intent", HOMEPAGE_DEMO_CLAIM_AUTH_INTENT);

  return redirectUrl.toString();
}

export async function POST(req: NextRequest) {
  try {
    let requestBody: SignupRequestBody | null;

    try {
      requestBody = parseSignupRequestBody(await req.json());
    } catch {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Missing email or password" },
        { status: 400 }
      );
    }

    if (!requestBody?.email || !requestBody.password) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Missing email or password" },
        { status: 400 }
      );
    }

    const normalizedEmail = String(requestBody.email).trim().toLowerCase();
    const normalizedPassword = String(requestBody.password);
    const homepageDemoClaimIntent =
      typeof requestBody.intent === "string"
        ? parseHomepageDemoClaimAuthIntent(requestBody.intent)
        : null;

    if (normalizedPassword.length < 6) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const origin = getAuthOrigin(req.nextUrl.origin);
    if (!origin) return new NextResponse(null, { status: 503 });
    const hasProPurchaseIntent = isProPurchaseIntent(
      req.cookies.get(PRO_PURCHASE_INTENT_COOKIE_NAME)?.value
    );
    const postAuthDestination =
      homepageDemoClaimIntent === null
        ? getDestinationForProPurchaseIntent(hasProPurchaseIntent)
        : HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH;
    const emailRedirectTo =
      homepageDemoClaimIntent === null
        ? buildEmailConfirmationRedirect(origin, postAuthDestination)
        : buildHomepageDemoClaimEmailConfirmationRedirect(origin);

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password: normalizedPassword,
      options: {
        emailRedirectTo,
      },
    });

    if (error) {
      console.error("Signup rejected by the authentication provider");
      return NextResponse.json(
        { code: "SIGNUP_FAILED", error: "Could not create your account. Check your details and try again." },
        { status: 400 }
      );
    }

    if (data.user?.id) {
      scheduleEmailSignupAttributionCapture({
        request: req,
        userId: data.user.id,
        authFlow: "email_signup",
      });
    }

    const needsEmailConfirmation = !data.session;

    if (!needsEmailConfirmation && data.user?.email) {
      const appUser = await ensureUser({
        id: data.user.id,
        email: data.user.email,
      });

      scheduleSignupAttribution({
        request: req,
        userId: appUser.id,
        authFlow: "email_signup",
      });
    }

    const destination = postAuthDestination === "/dashboard" && localDemoIntent(req.cookies)
      ? HOMEPAGE_DEMO_CLAIM_CONTINUATION_PATH : postAuthDestination;
    const response = NextResponse.json({
      success: true,
      user: data.user,
      needsEmailConfirmation,
      ...(needsEmailConfirmation ? {} : { destination }),
    });
    if (needsEmailConfirmation) rememberConfirmationEmail(response, normalizedEmail, "/check-email");
    return response;
  } catch {
    return NextResponse.json({ code: "INTERNAL_ERROR", error: "Unexpected error" }, { status: 500 });
  }
}
