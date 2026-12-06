import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCreemReturnUrl } from "@/lib/billing/creem-return-url.server";
import { createCreemCheckout } from "@/lib/billing/create-creem-checkout";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";
import { ensureUser } from "@/lib/supabase/ensureUser";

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

    await ensureUser({ id: user.id, email: user.email });
    const checkout = await createCreemCheckout({
      userId: user.id,
      email: user.email,
      requestId: randomUUID(),
      successUrl: getCreemReturnUrl(req.nextUrl.origin, "/dashboard/billing?credits=success"),
      creditPack: parsed.data.pack,
    });
    if (checkout.ok) {
      return NextResponse.json({ url: checkout.checkoutUrl }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "checkout_unavailable" }, { status: 503 });
  } catch {
    return NextResponse.json({ error: "checkout_unavailable" }, { status: 500 });
  }
}
