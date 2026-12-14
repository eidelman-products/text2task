// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createElement, type AnchorHTMLAttributes, type ImgHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";

import HomepageDemoReviewPage, { metadata } from "./page";

vi.mock("next/image", () => ({
  default: ({
    priority: _priority,
    alt,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) =>
    createElement("img", {
      ...props,
      alt: typeof alt === "string" ? alt : "",
    }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch: _prefetch,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("HomepageDemoReviewPage", () => {
  it("mounts the public review client", () => {
    render(<HomepageDemoReviewPage />);
    expect(screen.getByRole("link", { name: "Text2Task home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    expect(screen.getByText("Waiting for your draft")).toBeInTheDocument();
    expect(screen.queryByText("Your project draft is ready")).not.toBeInTheDocument();
    expect(metadata.title).toBe("Your project draft is ready | Text2Task");
  });

  it("keeps the temporary review route out of indexing", () => {
    expect(metadata.robots).toMatchObject({
      index: false,
      follow: false,
      nocache: true,
      googleBot: {
        index: false,
        follow: false,
        noimageindex: true,
      },
    });
  });
});
