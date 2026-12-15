import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";

const lifetime = 10 * 60;

export function recoveryKey() {
  const key = process.env.AUTH_RECOVERY_SIGNING_KEY;
  return key && /^[a-fA-F0-9]{64}$/.test(key) ? Buffer.from(key, "hex") : null;
}

function cookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-t2t-recovery" : "t2t-recovery";
}

function signature(key: Buffer, id: string, accessToken: string, challenge: string) {
  return createHmac("sha256", key)
    .update(JSON.stringify(["reset-v1", id, accessToken, challenge]))
    .digest("base64url");
}

export function setRecoveryMarker(response: NextResponse, id: string, accessToken: string) {
  const key = recoveryKey();
  if (!key || !accessToken || !id) throw new Error("Recovery unavailable");
  const challenge = Date.now() + "." + randomBytes(24).toString("base64url");
  response.cookies.set(cookieName(), challenge + "." + signature(key, id, accessToken, challenge), {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: "/", maxAge: lifetime,
  });
}

export function clearRecoveryMarker(response: NextResponse) {
  response.cookies.set(cookieName(), "", {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: "/", maxAge: 0, expires: new Date(0),
  });
}

// Bind both the displayed form and the HttpOnly cookie. A second recovery in
// another tab replaces the cookie but cannot retarget an already opened form.
export async function recoveryChallenge(
  auth: Pick<SupabaseClient["auth"], "getUser" | "getSession">,
  cookies: { get(name: string): { value: string } | undefined }
) {
  const key = recoveryKey();
  const marker = cookies.get(cookieName())?.value;
  if (!key || !marker || !/^\d{13}\.[\w-]{32}\.[\w-]{43}$/.test(marker)) return null;
  const [issued, nonce, mac] = marker.split(".");
  const age = Date.now() - Number(issued);
  if (age < 0 || age >= lifetime * 1000) return null;

  // Never trust the cookie's session.user. Validate the very same access token
  // with Auth before comparing the signed binding. Refresh fails closed.
  const { data, error } = await auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) return null;
  const result = await auth.getUser(token);
  const id = result.data.user?.id;
  if (result.error || !id) return null;
  const challenge = issued + "." + nonce;
  const expected = signature(key, id, token, challenge);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(mac)) ? challenge : null;
}
