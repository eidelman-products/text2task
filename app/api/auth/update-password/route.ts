import { clearRecoveryMarker, recoveryChallenge } from "@/lib/auth/recovery.server";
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

  const supabase = await createClient();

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

  const { error: signOutError } = await supabase.auth.signOut();

  if (signOutError) {
    console.error("update password signOut error:");
  }

  const response = NextResponse.redirect(new URL("/login?reset=1", appOrigin), 303);
  clearRecoveryMarker(response);
  return response;
}
