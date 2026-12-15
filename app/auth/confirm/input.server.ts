import "server-only";
import { randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getHomepageDemoTrustedClientIpIdentity } from "@/lib/homepage-demo/client-ip.server";

export const lifetime = 600;
const maxBytes = 4096;
const maxEntries = 10000;
const used = new Map<string, number>();
const attempts = new Map<string, { count: number; until: number }>();

function cookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-t2t-confirm" : "t2t-confirm";
}

export function newChallenge() {
  return Date.now() + "." + randomBytes(32).toString("base64url");
}

export function challengeCookie(response: NextResponse, challenge = "") {
  response.cookies.set(cookieName(), challenge, {
    path: "/", httpOnly: true, sameSite: "strict",
    secure: process.env.NODE_ENV === "production", maxAge: challenge ? lifetime : 0,
  });
}

// Bounded per-instance burst/replay guard. Supabase is authoritative for
// one-time consumption across instances. No token or hint is retained.
export function allowAttempt(request: NextRequest) {
  const now = Date.now();
  let key = "local";
  if (process.env.VERCEL === "1") {
    try {
      key = getHomepageDemoTrustedClientIpIdentity(request.headers).normalizedIdentity;
    } catch {
      key = "unknown";
    }
  }
  for (const [id, entry] of attempts) {
    if (entry.until > now) break;
    attempts.delete(id);
  }
  const entry = attempts.get(key);
  if (entry) return ++entry.count <= 12;
  if (attempts.size >= maxEntries) return false;
  attempts.set(key, { count: 1, until: now + 60000 });
  return true;
}

export function consumeChallenge(request: NextRequest, challenge: string | null) {
  if (!challenge || !/^\d{13}\.[\w-]{43}$/.test(challenge) ||
      request.cookies.get(cookieName())?.value !== challenge) return false;
  const now = Date.now();
  const age = now - Number(challenge.split(".")[0]);
  if (age < 0 || age >= lifetime * 1000) return false;
  for (const [id, until] of used) {
    if (until > now) break;
    used.delete(id);
  }
  if (used.has(challenge) || used.size >= maxEntries) return false;
  used.set(challenge, now + lifetime * 1000);
  return true;
}

export async function readForm(request: NextRequest) {
  if (!/^application\/x-www-form-urlencoded(?:;\s*charset=UTF-8)?$/i.test(
    request.headers.get("content-type") ?? ""
  ) || Number(request.headers.get("content-length")) > maxBytes) return null;

  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
    if (/%(?![\da-f]{2})/i.test(raw)) return null;
    const form = new URLSearchParams(raw);
    for (const name of form.keys()) {
      if (!["csrf", "token_hash", "type", "redirect_to", "sign_out"].includes(name) ||
          form.getAll(name).length !== 1) return null;
    }
    return form;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
