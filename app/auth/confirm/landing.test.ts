// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { landing } from "./landing.server";

async function open(hash: string) {
  const html = await landing(true).text();
  const page = new DOMParser().parseFromString(html, "text/html");
  const history = { replaceState: vi.fn() };
  const fetch = vi.fn(async () => ({ status: 409, json: async () => ({ account: "other@example.test" }) }));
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
  expect(links[1].textContent.trim()).toBe(links[0].href);
  const url = new URL(links[0].href);
  expect(url.origin + url.pathname + url.search).toBe(site + "/auth/confirm?v=2");
  const { page, fetch } = await open(url.hash);
  const form = page.querySelector("form");
  expect(form?.hidden).toBe(false);
  expect(form?.textContent).toContain(recovery ? "Continue to reset password" : "Confirm my email");
  const once = vi.fn();
  fetch.mockImplementation(async (...args) => {
    once(...args);
    return { status: 409, json: async () => ({ account: "other@example.test" }) };
  });
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  form?.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(fetch).toHaveBeenCalledOnce();
  const [action, options] = once.mock.calls[0];
  expect(new URL(action).pathname).toBe("/auth/confirm");
  expect(options).toMatchObject({ method: "POST", referrerPolicy: "no-referrer", credentials: "same-origin" });
  expect(options.body.get("type")).toBe(recovery ? "recovery" : "email");
  expect(options.body.get("token_hash")).toBe("pkce_fixture");
  expect(options.body.get("redirect_to")).toBe(recovery ? null : hint);
  await vi.waitFor(() => expect(page.querySelector("h1")?.textContent).toBe("You're signed in as other@example.test"));
});
