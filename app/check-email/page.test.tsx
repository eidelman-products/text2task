// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import CheckEmail from "./page";
import Login from "../login/page";
import Signup from "../signup/page";
import ForgotPassword from "../forgot-password/page";

let params = new URLSearchParams();
const push = vi.fn();
const jar = new Map<string, { value: string }>();
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useSearchParams: () => params }));
afterEach(() => {
  vi.unstubAllGlobals();
  jar.clear();
  push.mockClear();
});

it.each([
  ["invalid_link", "This link is incomplete."],
  ["confirmation_failed", "Your email may already be confirmed."],
  ["link_rejected", "This link may have expired or already been used."],
])("explains %s and preserves the original browser's save path", async (error, message) => {
  params = new URLSearchParams({ error, intent: "homepage-demo-claim" });
  render(await CheckEmail());
  expect(screen.getByText(message, { exact: false })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Already confirmed on another device? Log in here to save your project." }))
    .toHaveAttribute("href", "/login?intent=homepage-demo-claim");
  expect(screen.queryByText("Confirmation link expired")).toBeNull();
});

it("preserves the demo intent on login and offers a new recovery request", async () => {
  const { container } = render(await Login({
    searchParams: Promise.resolve({ intent: "homepage-demo-claim", error: "recovery_verifier" }),
  }));
  expect(container.querySelector('input[name="intent"]')).toHaveValue("homepage-demo-claim");
  expect(screen.getByText(/Request a fresh reset link/)).toBeInTheDocument();
  expect(container.querySelector('a[href="/forgot-password?intent=homepage-demo-claim"]')).toBeTruthy();
  const forgot = render(await ForgotPassword({ searchParams: Promise.resolve({ intent: "homepage-demo-claim" }) }));
  expect(forgot.container.querySelector('input[name="intent"]')).toHaveValue("homepage-demo-claim");
  expect(screen.getByRole("link", { name: "Back to log in" })).toHaveAttribute("href", "/login?intent=homepage-demo-claim");
});

it.each(["", "homepage-demo-claim"])("keeps signup and resend addresses out of URLs (intent %s)", async intent => {
  params = new URLSearchParams({ intent });
  const email = "person+demo@example.test";
  const fetch = vi.fn(async () => Response.json({ needsEmailConfirmation: true }));
  vi.stubGlobal("fetch", fetch);
  const signup = render(<Signup />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: email } });
  fireEvent.change(signup.container.querySelector("#password")!, { target: { value: "test-password" } });
  fireEvent.submit(signup.container.querySelector("form")!);
  await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith(intent ? "/check-email?intent=homepage-demo-claim" : "/check-email"));
  signup.unmount();
  jar.set("t2t-confirmation-email", { value: email });
  render(await CheckEmail());
  expect(screen.getByText(email)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resend confirmation email" }));
  await screen.findByText(/we sent a new link/);
  expect(fetch).toHaveBeenLastCalledWith("/api/auth/resend-confirmation", expect.objectContaining({
    method: "POST", body: JSON.stringify(intent ? { email, intent } : { email }),
  }));
});

it("ignores old email query parameters and permits manual resend after cookie expiry", async () => {
  params = new URLSearchParams({ email: "stale@example.test" });
  render(await CheckEmail());
  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(screen.queryByText("stale@example.test")).toBeNull();
});

it.each([
  ["homepage-demo-claim", true],
  ["", false],
])("shows the demo save note on login and signup only for the demo (intent %j)", async (intent, shown) => {
  params = new URLSearchParams({ intent });
  const login = render(await Login({ searchParams: Promise.resolve({ intent }) }));
  expect(screen.getByRole("heading", { level: 1, name: "Log in to Text2Task" })).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Log in" })).toHaveLength(1);
  expect(Boolean(screen.queryByText("Your project will be saved"))).toBe(shown);
  login.unmount();
  render(<Signup />);
  expect(screen.getByRole("button", { name: "Sign up" })).toHaveAttribute("data-variant", "primary");
  expect(Boolean(screen.queryByText("Your project will be saved"))).toBe(shown);
});
