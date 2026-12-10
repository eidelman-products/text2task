import { NextResponse } from "next/server";
import { z } from "zod";
import { findOutstandingCheckouts, verifyCheckout, verifyOutstandingCheckout } from "@/lib/billing/checkout-verification.server";
import { checkoutId, orderId } from "@/lib/billing/creem-evidence.server";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import { createClient } from "@/lib/supabase/server";

const input = z.strictObject({
  checkoutId: checkoutId.optional(),
  orderId: orderId.optional(),
  kind: z.enum(["pro", "credits"]).optional(),
}).refine(value => Boolean(value.checkoutId || value.kind) && (!value.orderId || value.checkoutId));
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ status: "rejected" }, { status: 400, headers });

  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return NextResponse.json({ status: "rejected" }, { status: 401, headers });

    const reference = parsed.data;
    if (reference.checkoutId) {
      const result = await verifyCheckout({ userId: user.id, id: reference.checkoutId, expectedOrderId: reference.orderId });
      return NextResponse.json({ status: result.status === "open" ? "pending" : result.status }, { headers });
    }

    const attempts = await findOutstandingCheckouts(user.id,
      reference.kind === "pro" ? ["upgrade_pro"] : ["credits_100", "credits_300"]);
    if (attempts.length === 0) return NextResponse.json({ status: "closed" }, { headers });
    let pending = false;
    for (const attempt of attempts) {
      const result = await verifyOutstandingCheckout(attempt);
      if (result.status === "confirmed") return NextResponse.json({ status: "confirmed" }, { headers });
      if (result.status !== "closed") pending = true;
    }
    return NextResponse.json({ status: pending ? "pending" : "closed" }, { headers });
  } catch {
    return NextResponse.json({ status: "pending" }, { status: 503, headers });
  }
}
