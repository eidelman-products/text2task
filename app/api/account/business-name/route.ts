import { NextResponse } from "next/server";
import { z } from "zod";
import { hasAllowedAppOrigin } from "@/lib/http/app-origin.server";
import {
  BUSINESS_NAME_KEY,
  cleanShareOwnerName,
  getSavedShareOwnerName,
} from "@/lib/share/share-owner-name.server";
import { createClient } from "@/lib/supabase/server";

// Raw input bound only; the stored value uses the share-name sanitizer
// (control characters removed, trimmed, at most 120 characters).
const requestSchema = z.object({ businessName: z.string().max(1000) }).strict();

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!hasAllowedAppOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }

  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a business name of up to 120 characters." }, { status: 400, headers });
  }

  // An empty value clears the business name, so share links fall back to
  // the remembered share name and then the account name.
  const businessName = cleanShareOwnerName(parsed.data.businessName) ?? null;
  const { data, error: updateError } = await supabase.auth.updateUser({ data: { [BUSINESS_NAME_KEY]: businessName } });
  if (updateError || !data.user) {
    return NextResponse.json({ error: "Could not save your business name. Try again." }, { status: 502, headers });
  }

  const metadata = data.user.user_metadata;
  return NextResponse.json({
    businessName: cleanShareOwnerName(metadata?.[BUSINESS_NAME_KEY]) ?? null,
    shareName: getSavedShareOwnerName(metadata) ?? null,
  }, { headers });
}
