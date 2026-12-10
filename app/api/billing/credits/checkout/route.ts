import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCreemReturnUrl } from "@/lib/billing/creem-return-url.server";
import { getOrCreateBillingCheckout } from "@/lib/billing/get-or-create-pro-checkout";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

const input = z.strictObject({ pack: z.enum(["credits_100", "credits_300"]) });

export async function POST(req: NextRequest) {
  if (!hasAllowedAppOrigin(req.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid credit pack" }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const checkout = await getOrCreateBillingCheckout({
      user: { id: user.id, email: user.email },
      successUrl: getCreemReturnUrl(req.nextUrl.origin, "/dashboard/billing?credits=success"),
      intent: parsed.data.pack,
    });
    const headers = { "Cache-Control": "no-store" };
    if (checkout.status === "checkout_ready") return NextResponse.json({ url: checkout.checkoutUrl }, { headers });
    if (checkout.status === "payment_confirmed") return NextResponse.json({ status: "confirmed" }, { headers });
    if (checkout.status === "creation_in_progress") return NextResponse.json({ status: "pending" }, { status: 202, headers });
    return NextResponse.json({ error: "checkout_unavailable" }, { status: checkout.status === "already_pro" ? 403 : 503, headers });
  } catch {
    return NextResponse.json({ error: "checkout_unavailable" }, { status: 500 });
  }
}
