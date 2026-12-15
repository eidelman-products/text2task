// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import CheckEmail from "./page";
import Login from "../login/page";

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => params }));

it.each([
  ["invalid_link", "This link is incomplete."],
  ["confirmation_failed", "Your email may already be confirmed."],
  ["link_rejected", "This link may have expired or already been used."],
])("explains %s and preserves the original browser's save path", (error, message) => {
  params = new URLSearchParams({ error, intent: "homepage-demo-claim" });
  render(<CheckEmail />);
  expect(screen.getByText(message, { exact: false })).toBeInTheDocument();
  expect(screen.getByText("Sign in here to save your project.")).toHaveAttribute("href", "/login?intent=homepage-demo-claim");
  expect(screen.queryByText("Confirmation link expired")).toBeNull();
});

it("preserves the demo intent on login and offers a new recovery request", async () => {
  const { container } = render(await Login({
    searchParams: Promise.resolve({ intent: "homepage-demo-claim", error: "recovery_verifier" }),
  }));
  expect(container.querySelector('input[name="intent"]')).toHaveValue("homepage-demo-claim");
  expect(screen.getByText(/Request a fresh reset link/)).toBeInTheDocument();
  expect(container.querySelector('a[href="/forgot-password"]')).toBeTruthy();
});
