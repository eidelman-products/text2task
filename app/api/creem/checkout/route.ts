import { NextRequest, NextResponse } from "next/server";
import { getCreemReturnUrl } from "@/lib/billing/creem-return-url.server";
import { getOrCreateProCheckout } from "@/lib/billing/get-or-create-pro-checkout";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  if (!hasAllowedAppOrigin(req.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user?.id || !user.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await getOrCreateProCheckout({
      user: {
        id: user.id,
        email: user.email,
      },
      successUrl: getCreemReturnUrl(req.nextUrl.origin),
    });

    if (result.status === "checkout_ready") {
      return NextResponse.json({
        url: result.checkoutUrl,
        checkoutUrl: result.checkoutUrl,
      });
    }

    if (result.status === "already_pro") {
      return NextResponse.json({ error: "already_pro" }, { status: 409 });
    }

    if (result.status === "creation_in_progress") {
      return NextResponse.json(
        { error: "checkout_in_progress" },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "checkout_unavailable" },
      { status: 503 }
    );
  } catch {
    console.error("Creem checkout request failed");

    return NextResponse.json(
      { error: "checkout_unavailable" },
      { status: 500 }
    );
  }
}
