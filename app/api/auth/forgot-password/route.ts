import { NextRequest, NextResponse } from "next/server";
import { getAuthOrigin } from "@/lib/http/app-origin.server";
import { parseHomepageDemoClaimAuthIntent } from "@/lib/auth/homepage-demo-auth-intent";
import { localDemoIntent } from "@/lib/homepage-demo/local-claim.server";
import { createClient } from "@/lib/supabase/server";

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function POST(request: NextRequest) {
  const appOrigin = getAuthOrigin(request.nextUrl.origin);
  if (!appOrigin) return new NextResponse(null, { status: 503 });
  const formData = await request.formData().catch(() => null);
  const emailValue = formData?.get("email");
  const intent = parseHomepageDemoClaimAuthIntent(formData?.getAll("intent")) ?? localDemoIntent(request.cookies);
  const back = new URL("/forgot-password", appOrigin);
  if (intent) back.searchParams.set("intent", intent);

  const email =
    typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

  if (!email || !isValidEmail(email)) {
    back.searchParams.set("error", "invalid_email");
    return NextResponse.redirect(back, 303);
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

  back.searchParams.set("sent", "1");
  return NextResponse.redirect(back, 303);
}
