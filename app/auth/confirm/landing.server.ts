import "server-only";
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { challengeCookie, newChallenge } from "./input.server";

export function protect(response: NextResponse, nonce?: string) {
  const source = nonce ? "'nonce-" + nonce + "'" : "'none'";
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Content-Security-Policy", [
    "default-src 'none'", "script-src " + source, "style-src " + source,
    "connect-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  ].join("; "));
  return response;
}

const choices = `<p>To use the emailed link, open it in a separate private browser, or sign out from the dashboard and reopen the original email.</p>
<a href="/dashboard">Keep this account and go to dashboard</a>`;

function page(content: string, script = "") {
  const nonce = randomBytes(20).toString("base64");
  return protect(new NextResponse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Email verification | Text2Task</title>
<script nonce="${nonce}">(() => {
  const fragment = location.hash.slice(1);
  history.replaceState(null, "", "/auth/confirm");
  ${script}
})();</script>
<style nonce="${nonce}">
body{margin:0;min-height:100svh;display:grid;place-items:center;background:#f4f8ff;color:#0f172a;font:16px/1.55 system-ui}
main{max-width:26rem;margin:1rem;padding:2rem;border:1px solid #dbeafe;border-radius:22px;background:white;text-align:center;overflow-wrap:anywhere}
strong,a{color:#1d4ed8}h1{font-size:1.6rem;line-height:1.2}p{color:#475569}
button{font:inherit;font-weight:700;border:0;border-radius:14px;background:#0f172a;color:white;width:100%;padding:14px;cursor:pointer}
button:disabled{opacity:.65;cursor:wait}
</style></head><body><main><strong>Text2Task</strong>${content}</main></body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }), nonce);
}

export function signedIn(email: string) {
  const safe = email.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return page(`<h1>You're signed in as ${safe}</h1>${choices}`);
}

export function landing(enabled: boolean) {
  const csrf = newChallenge();
  const response = page(`<h1 id="title">Check your email link</h1>
<p id="message">This link is incomplete. Open the full link in your latest email. Use a browser with JavaScript enabled.</p>
<form hidden method="post" action="/auth/confirm" autocomplete="off"><button type="submit"></button></form>
<div id="choices" hidden>${choices}</div>`, enabled ? String.raw`
  if (!fragment || fragment.length > 3072 || /%(?![\da-f]{2})/i.test(fragment)) return;
  const fields = new URLSearchParams(fragment);
  for (const name of fields.keys()) {
    if (!["token_hash", "type", "redirect_to"].includes(name) || fields.getAll(name).length !== 1) return;
  }
  const hash = fields.get("token_hash");
  const type = fields.get("type");
  const recovery = type === "recovery";
  if (!hash || !/^[!-~]{1,512}$/.test(hash) || (!recovery && type !== "email") ||
      (recovery && fields.has("redirect_to")) || (fields.get("redirect_to") || "").length > 1024) return;
  document.addEventListener("DOMContentLoaded", () => {
    const form = document.querySelector("form");
    const button = document.querySelector("button");
    const title = document.getElementById("title");
    const message = document.getElementById("message");
    title.textContent = recovery ? "Reset your password" : "Confirm your email";
    message.textContent = "Continue only if you requested this email.";
    button.textContent = recovery ? "Continue to reset password" : "Confirm my email";
    form.hidden = false;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      fields.set("csrf", "${csrf}");
      try {
        // Native forms omit the trusted Origin under no-referrer. Send the
        // same form encoding with fetch and follow only same-origin redirects.
        const response = await fetch(form.action, {
          method: "POST", body: fields, headers: { "x-t2t-confirm": "1" },
          credentials: "same-origin", referrerPolicy: "no-referrer", cache: "no-store"
        });
        if (response.redirected && response.status === 204 && new URL(response.url).origin === location.origin) {
          location.replace(response.url);
          return;
        }
        if (response.status === 409) {
          const { account } = await response.json();
          title.textContent = "You're signed in as " + account;
          message.textContent = "This link has not been used.";
          document.getElementById("choices").hidden = false;
          return;
        }
        message.textContent = response.status === 429
          ? "Too many attempts. Wait a minute and reopen your email."
          : "Reopen the full link in your latest email and try again.";
      } catch {
        message.textContent = "We couldn’t finish signing you in. Try again or contact support@text2task.com.";
      } finally {
        form.hidden = true;
        fields.delete("token_hash");
      }
    });
  });
` : "");
  if (enabled) challengeCookie(response, csrf);
  return response;
}
