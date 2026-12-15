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
    "img-src 'self'", "connect-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  ].join("; "));
  return response;
}

const dashboard = '<a href="/dashboard">Keep this account and go to dashboard</a>';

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
*{box-sizing:border-box}
body{margin:0;min-height:100svh;padding:24px;display:grid;place-items:center;color:#041835;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;
  background:radial-gradient(circle at 50% 0%,rgba(219,234,254,.92),transparent 36%),radial-gradient(circle at 12% 18%,rgba(226,232,240,.72),transparent 28%),linear-gradient(135deg,#f8fbff,#eef5ff 48%,white)}
main{display:grid;gap:20px;width:100%;max-width:444px;padding:34px 30px;border:1px solid rgba(203,213,225,.82);border-radius:28px;
  background:rgba(255,255,255,.95);box-shadow:0 28px 90px rgba(15,23,42,.13);text-align:center;overflow-wrap:anywhere}
img{width:164px;max-width:100%;height:auto;justify-self:center}
.account{display:block;margin-top:12px;font-size:16px;line-height:1.4;letter-spacing:normal;font-weight:600;overflow-wrap:anywhere}
h1,p{margin:0}h1{font-size:clamp(28px,4.8vw,34px);font-weight:850;line-height:1.06;letter-spacing:-.04em}
p{color:#5F6C84;font-size:15px;line-height:1.65}h1+p{margin-top:10px}
a{color:#006DF5;font-size:14px;font-weight:650;text-underline-offset:3px}
button{appearance:none;width:100%;min-height:52px;padding:12px;border:0;border-radius:14px;background:#006DF5;color:white;
  font:inherit;font-size:15px;font-weight:700;cursor:pointer;box-shadow:0 8px 20px rgba(0,109,245,.18)}
button:disabled{opacity:.72;cursor:wait;box-shadow:none}
button:focus-visible,a:focus-visible{outline:3px solid #041835;outline-offset:3px}
@media(max-width:640px){body{padding:16px}main{border-radius:24px;padding:28px 22px;gap:18px}}
</style></head><body><main><img src="/text2task-logo.png" width="164" alt="Text2Task">${content}</main></body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }), nonce);
}

export function signedIn(email: string) {
  const safe = email.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return page(`<h1>You're signed in as <bdi class="account">${safe}</bdi></h1>
<p>To use this older link, sign out from the dashboard and reopen the email in the browser where you requested it.</p>
${dashboard}`);
}

export function landing(enabled: boolean) {
  const csrf = newChallenge();
  const response = page(`<div aria-live="polite"><h1 id="title">Check your email link</h1>
<p id="message">This link is incomplete. Open the full link in your latest email. Use a browser with JavaScript enabled.</p></div>
<form hidden method="post" action="/auth/confirm" autocomplete="off"><button type="submit"></button></form>
<div id="choices" hidden>${dashboard}</div>`, enabled ? String.raw`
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
    const choices = document.getElementById("choices");
    let csrf = "${csrf}";
    let signOut = "";
    function ready() {
      title.textContent = recovery ? "Reset your password" : "Confirm your email";
      message.textContent = "Continue only if you requested this email.";
      button.textContent = recovery ? "Continue to reset password" : "Confirm my email";
      button.disabled = false;
      choices.hidden = true;
      form.hidden = false;
    }
    ready();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = signOut ? "Signing out…" : recovery ? "Continuing…" : "Confirming…";
      choices.hidden = true;
      const body = signOut ? new URLSearchParams({ sign_out: signOut }) : new URLSearchParams(fields);
      body.set("csrf", csrf);
      try {
        // Native forms omit the trusted Origin under no-referrer. Send the
        // same form encoding with fetch and follow only same-origin redirects.
        const response = await fetch(form.action, {
          method: "POST", body, headers: { "x-t2t-confirm": "1" },
          credentials: "same-origin", referrerPolicy: "no-referrer", cache: "no-store"
        });
        if (!signOut && response.redirected && response.status === 204 && new URL(response.url).origin === location.origin) {
          location.replace(response.url);
          return;
        }
        if (response.status === 409) {
          const step = await response.json();
          csrf = step.csrf;
          signOut = step.signOut;
          title.textContent = "You're signed in as ";
          const account = document.createElement("bdi");
          account.className = "account";
          account.textContent = step.account;
          title.append(account);
          message.textContent = "This link has not been used.";
          button.textContent = "Sign out and continue";
          button.disabled = false;
          choices.hidden = false;
          return;
        }
        if (signOut && response.status === 200 && !response.redirected) {
          csrf = (await response.json()).csrf;
          signOut = "";
          ready();
          return;
        }
        message.textContent = response.status === 429
          ? "Too many attempts. Wait a minute and reopen your email."
          : "Reopen the full link in your latest email and try again.";
      } catch {
        message.textContent = "We couldn’t finish. Reopen your email and try again.";
      }
      if (signOut) {
        message.textContent = "We couldn’t sign you out. Reopen your email and try again.";
        choices.hidden = false;
      }
      form.hidden = true;
      fields.delete("token_hash");
    });
  });
` : "");
  if (enabled) challengeCookie(response, csrf);
  return response;
}
