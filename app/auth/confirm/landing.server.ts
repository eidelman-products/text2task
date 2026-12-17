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
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;min-height:100svh;padding:48px 24px 40px;display:grid;justify-items:center;align-content:start;background:#F7F8FB;color:#041835;
  font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
main{display:grid;gap:18px;width:100%;max-width:420px;padding:28px;border:1px solid #E4E8F0;border-radius:10px;background:#fff;
  text-align:center;overflow-wrap:anywhere}
img{width:140px;max-width:100%;height:auto;justify-self:center}
.account{display:block;margin-top:8px;font:600 15px/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
h1,p{margin:0}h1{font:700 24px/1.25 "DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
p{color:#3B4A63;font-size:14px}h1+p{margin-top:6px}
form,#choices{display:grid}
button,#choices a,main>a{appearance:none;display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;padding:8px 14px;
  border:1px solid transparent;border-radius:8px;font:600 14px/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}
button{background:#006DF5;color:#fff}button:not(:disabled):hover{background:#005FE0}
button:disabled{background:#EEF1F6;color:#5F6C84;cursor:wait}
#choices a,main>a{border-color:#7D889B;background:#fff;color:#041835;text-decoration:none}:is(#choices,main)>a:hover{background:#F7F8FB}
button:focus-visible,a:focus-visible{outline:2px solid #0059D1;outline-offset:2px}
@media(max-width:480px){body{padding:24px 16px 32px}main{padding:20px;gap:16px}h1{font-size:22px}}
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
