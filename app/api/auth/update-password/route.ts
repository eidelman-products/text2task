import { clearRecoveryMarker, recoveryChallenge } from "@/lib/auth/recovery.server";
import { localDemoIntent } from "@/lib/homepage-demo/local-claim.server";
import { NextRequest, NextResponse } from "next/server";
import {
  getCanonicalAppOrigin,
  hasAllowedAppOrigin,
} from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin || !hasAllowedAppOrigin(request.nextUrl.origin)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const appOrigin = getCanonicalAppOrigin(request.nextUrl.origin);
  const formData = await request.formData().catch(() => null);

  const passwordValue = formData?.get("password");
  const confirmPasswordValue = formData?.get("confirmPassword");

  const password = typeof passwordValue === "string" ? passwordValue : "";
  const confirmPassword =
    typeof confirmPasswordValue === "string" ? confirmPasswordValue : "";

  if (!password || password.length < 8) {
    return NextResponse.redirect(
      new URL("/reset-password?error=password_too_short", appOrigin),
      303
    );
  }

  if (password !== confirmPassword) {
    return NextResponse.redirect(
      new URL("/reset-password?error=passwords_do_not_match", appOrigin),
      303
    );
  }

  // USER_UPDATED writes a session before signOut runs. Never publish that
  // intermediate session, even if remote revocation subsequently fails.
  const authCookies = new Set<string>();
  const supabase = await createClient(writes => {
    for (const { name } of writes) authCookies.add(name);
  });

  const challenge = await recoveryChallenge(supabase.auth, request.cookies);
  if (!challenge || formData?.getAll("recovery").length !== 1 || formData.get("recovery") !== challenge) {
    return NextResponse.redirect(
      new URL("/reset-password?error=missing_session", appOrigin),
      303
    );
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password,
  });

  if (updateError) {
    console.error("update password route error:");

    return NextResponse.redirect(
      new URL("/reset-password?error=update_failed", appOrigin),
      303
    );
  }

  try {
    const { error } = await supabase.auth.signOut();
    if (error) console.error("Password updated but remote sign-out failed.");
  } catch {
    console.error("Password updated but remote sign-out failed.");
  }

  // Recovery mail can open on a different device. Only resume a demo
  // belonging to this browser, never transfer its intent in the email.
  const login = new URL("/login?reset=1", appOrigin);
  const intent = localDemoIntent(request.cookies);
  if (intent) login.searchParams.set("intent", intent);
  const response = NextResponse.redirect(login, 303);
  // The SSR adapter includes replaced and removed chunks in its writes.
  for (const name of authCookies) response.cookies.delete(name);
  clearRecoveryMarker(response);
  return response;
}
