// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import LandingHeader from "./landing-header";

const cookies = ["sb-fixture-auth-token", "sb-fixture-auth-token.0", "other-auth-token", "sb-fixture-auth-token-code-verifier"];

afterEach(() => {
  for (const name of cookies) document.cookie = `${name}=; path=/; max-age=0`;
});

it("keeps Log in and Start for free for signed-out visitors", () => {
  render(<LandingHeader workspaceAware />);
  expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Start for free" })).toHaveAttribute("href", "/signup");
  expect(screen.queryByRole("link", { name: "Go to your workspace" })).toBeNull();
});

it.each(["sb-fixture-auth-token", "sb-fixture-auth-token.0"])(
  "shows one workspace link when the %s session cookie is present", (name) => {
    document.cookie = `${name}=present; path=/`;
    render(<LandingHeader workspaceAware />);
    expect(screen.getByRole("link", { name: "Go to your workspace" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Start for free" })).toBeNull();
  },
);

it.each(["other-auth-token", "sb-fixture-auth-token-code-verifier"])(
  "ignores unrelated cookies such as %s", (name) => {
    document.cookie = `${name}=present; path=/`;
    render(<LandingHeader workspaceAware />);
    expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
  },
);

it("leaves other marketing headers unchanged", () => {
  document.cookie = "sb-fixture-auth-token=present; path=/";
  render(<LandingHeader />);
  expect(screen.getByRole("link", { name: "Log in" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Go to your workspace" })).toBeNull();
});
