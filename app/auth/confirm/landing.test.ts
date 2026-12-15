// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { landing } from "./landing.server";

async function open(hash: string) {
  const html = await landing(true).text();
  const page = new DOMParser().parseFromString(html, "text/html");
  const history = { replaceState: vi.fn() };
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    account: "other@example.test", csrf: "second", signOut: "binding",
  }, { status: 409 }));
  const script = page.querySelector("script")?.textContent ?? "";
  runInNewContext(script, { document: page, history, location: { hash }, URLSearchParams, fetch });
  page.dispatchEvent(new Event("DOMContentLoaded"));
  expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/auth/confirm");
  expect(fetch).not.toHaveBeenCalled();
  expect(page.documentElement.outerHTML).not.toContain("pkce_fixture");
  return { page, fetch };
}

it.each(["", "#type=signup&token_hash=x", "#token_hash=x&type=email&code=x",
  "#token_hash=x&type=email&type=recovery", "#token_hash=x&token_hash=y&type=email",
  "#type=recovery&token_hash=x&redirect_to=x", "#type=email&token_hash="])(
  "scrubs and keeps an incomplete or mixed link inert (%#)", async hash => {
    const { page } = await open(hash);
    expect(page.querySelector("form")?.hidden).toBe(true);
    expect(page.body.textContent).toContain("This link is incomplete.");
  }
);

it.each([
  ["normal", "next=/dashboard"], ["Pro", "next=/api/billing/continue"],
  ["demo", "intent=homepage-demo-claim"], ["resend", "intent=homepage-demo-claim"],
  ["recovery", "next=/reset-password"],
])("renders both %s links and submits the same-origin form only once after click", async (flow, query) => {
  const recovery = flow === "recovery";
  const template = readFileSync("docs/auth/" + (recovery ? "reset-password" : "confirm-signup") + ".html", "utf8");
  const site = "https://branch.vercel.app";
  const hint = site + "/auth/confirm?" + query;
  const html = template.replaceAll("{{ .SiteURL }}", site).replaceAll("{{ .TokenHash }}", "pkce_fixture")
    .replaceAll("{{ .RedirectTo }}", hint);
  expect(html).not.toContain("{{");
  const email = new DOMParser().parseFromString(html, "text/html");
  const links = [...email.querySelectorAll<HTMLAnchorElement>("a:not([href^='mailto:'])")];
  expect(links).toHaveLength(2);
  expect(links[0].href).toBe(links[1].href);
  expect(links[1].textContent.trim()).toBe(recovery ? "Open the reset page" : "Open the confirmation page");
  expect(email.body.textContent).not.toMatch(/token_hash|pkce_fixture|https?:\/\//);
  expect(links[0].style.backgroundColor).toBe("rgb(0, 109, 245)");
  expect(links[0].style.color).toBe("rgb(255, 255, 255)");
  const url = new URL(links[0].href);
  expect(url.origin + url.pathname + url.search).toBe(site + "/auth/confirm?v=2");
  const { page, fetch } = await open(url.hash);
  const form = page.querySelector("form");
  expect(form?.hidden).toBe(false);
  expect(form?.textContent).toContain(recovery ? "Continue to reset password" : "Confirm my email");
  expect(page.querySelector("img")?.getAttribute("src")).toBe("/text2task-logo.png");
  const button = page.querySelector("button");
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(fetch).toHaveBeenCalledOnce();
  expect(button?.disabled).toBe(true);
  expect(button?.textContent).toBe(recovery ? "Continuing…" : "Confirming…");
  const [action, options] = fetch.mock.calls[0];
  expect(new URL(String(action)).pathname).toBe("/auth/confirm");
  expect(options).toMatchObject({ method: "POST", referrerPolicy: "no-referrer", credentials: "same-origin" });
  if (!(options?.body instanceof URLSearchParams)) throw new Error("Expected form fields");
  expect(options.body.get("type")).toBe(recovery ? "recovery" : "email");
  expect(options.body.get("token_hash")).toBe("pkce_fixture");
  expect(options.body.get("redirect_to")).toBe(recovery ? null : hint);
  await vi.waitFor(() => expect(page.querySelector("h1")?.textContent).toBe("You're signed in as other@example.test"));
  expect(button?.textContent).toBe("Sign out and continue");
  expect(page.querySelector("#choices a")?.getAttribute("href")).toBe("/dashboard");
  expect(page.querySelector("#choices a")?.textContent).toBe("Keep this account and go to dashboard");
  fetch.mockResolvedValueOnce(Response.json({ csrf: "third" }));
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(button?.disabled).toBe(true);
  expect(button?.textContent).toBe("Signing out…");
  expect(String(fetch.mock.calls[1][1]?.body)).toBe("sign_out=binding&csrf=second");
  await vi.waitFor(() => expect(button?.disabled).toBe(false));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(button?.textContent).toBe(recovery ? "Continue to reset password" : "Confirm my email");
  expect(page.documentElement.outerHTML).not.toContain("pkce_fixture");
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  const retry = new URLSearchParams(String(fetch.mock.calls[2][1]?.body));
  expect(retry.get("csrf")).toBe("third");
  retry.delete("csrf");
  expect(retry.toString()).toBe(new URLSearchParams(url.hash.slice(1)).toString());
});

it("does not resubmit a link when sign-out fails", async () => {
  const { page, fetch } = await open("#type=recovery&token_hash=pkce_fixture");
  const submit = () => page.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
  submit();
  await vi.waitFor(() => expect(page.querySelector("button")?.textContent).toBe("Sign out and continue"));
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  submit();
  await vi.waitFor(() => expect(page.querySelector("form")?.hidden).toBe(true));
  expect(page.body.textContent).toContain("couldn’t sign you out");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(String(fetch.mock.calls[1][1]?.body)).not.toContain("pkce_fixture");
});
