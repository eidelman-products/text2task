// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { LoadingState } from "./loading-state";

describe("LoadingState", () => {
  it("announces a default label politely with a decorative spinner", () => {
    const { container } = render(<LoadingState />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading…");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(container.querySelector(".tt-spinner")).toHaveAttribute("aria-hidden", "true");
  });

  it("accepts a custom label", () => {
    render(<LoadingState label="Loading your projects…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your projects…");
  });
});
