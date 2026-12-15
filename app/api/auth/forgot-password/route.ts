import { NextRequest, NextResponse } from "next/server";
import { getAuthOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function POST(request: NextRequest) {
  const appOrigin = getAuthOrigin(request.nextUrl.origin);
  if (!appOrigin) return new NextResponse(null, { status: 503 });
  const formData = await request.formData().catch(() => null);
  const emailValue = formData?.get("email");

  const email =
    typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

  if (!email || !isValidEmail(email)) {
    return NextResponse.redirect(
      new URL("/forgot-password?error=invalid_email", appOrigin),
      303
    );
  }

  const supabase = await createClient();

  const redirectTo = new URL("/auth/confirm?next=/reset-password", appOrigin).href;

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });

  if (error) {
    // Keep the browser notice identical for account-dependent provider errors.
    console.error("Password reset email request failed");
  }

  return NextResponse.redirect(
    new URL("/forgot-password?sent=1", appOrigin),
    303
  );
}
