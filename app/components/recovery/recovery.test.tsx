// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/fonts", () => ({ fontClassName: "font-test" }));

const { default: NotFound } = await import("@/app/not-found");
const { default: ErrorPage } = await import("@/app/error");
const { default: GlobalError } = await import("@/app/global-error");
const { errorReference } = await import("./error-reference");

const SESSION_COOKIE = "sb-testproject-auth-token";

function signIn() {
  document.cookie = `${SESSION_COOKIE}=present; Path=/`;
}

afterEach(() => {
  document.cookie = `${SESSION_COOKIE}=; Max-Age=0; Path=/`;
});

describe("not-found page", () => {
  it("shows a branded 404 with one way home for signed-out visitors", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByText("Error code 404")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to homepage" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Go to your workspace" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "support@text2task.com" })).toHaveAttribute(
      "href",
      "mailto:support@text2task.com",
    );
  });

  it("offers the workspace instead when a session cookie is present", () => {
    signIn();
    render(<NotFound />);
    expect(screen.getByRole("link", { name: "Go to your workspace" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("link", { name: "Go to homepage" })).not.toBeInTheDocument();
  });
});

describe("error page", () => {
  it("retries, links home and never shows the error message", async () => {
    const retry = vi.fn();
    const user = userEvent.setup();
    const error = Object.assign(new Error("secret internal detail"), { digest: "1234567890" });
    render(<ErrorPage error={error} retry={retry} />);

    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByText("Reference 1234567890")).toBeInTheDocument();
    expect(screen.queryByText(/secret internal detail/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to homepage" })).toHaveAttribute("href", "/");

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("links to the workspace when signed in", () => {
    signIn();
    render(<ErrorPage error={new Error("x")} retry={() => {}} />);
    expect(screen.getByRole("link", { name: "Go to your workspace" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByText(/^Reference/)).not.toBeInTheDocument();
  });
});

describe("global-error page", () => {
  it("renders its own document with the recovery screen and no error message", () => {
    const html = renderToStaticMarkup(
      <GlobalError error={Object.assign(new Error("root layout secret"), { digest: "abc123" })} retry={() => {}} />,
    );
    expect(html).toMatch(/^<html lang="en">/);
    expect(html).toContain('<body class="font-test">');
    expect(html).toContain("<title>Something went wrong | Text2Task</title>");
    expect(html).toContain("Something went wrong");
    expect(html).toContain("Try again");
    expect(html).toContain("Reference abc123");
    expect(html).not.toContain("root layout secret");
  });
});

describe("errorReference", () => {
  it("only returns a short opaque digest", () => {
    expect(errorReference({ digest: "abc-123_X" })).toBe("Reference abc-123_X");
    expect(errorReference({ digest: "has spaces and <b>markup</b>" })).toBeUndefined();
    expect(errorReference({ digest: "x".repeat(65) })).toBeUndefined();
    expect(errorReference({ digest: 42 })).toBeUndefined();
    expect(errorReference(new Error("message only"))).toBeUndefined();
    expect(errorReference(null)).toBeUndefined();
    expect(errorReference("text")).toBeUndefined();
  });
});
