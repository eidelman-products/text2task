// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { toast } from "sonner";
import { showToast } from "./toast";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

it.each(["info", "success", "error"] as const)("sends the %s message through the accessible toaster", (tone) => {
  showToast("הפרויקט נשמר", tone);
  const message = vi.mocked(toast[tone]).mock.calls.at(-1)?.[0];
  if (typeof message === "function") throw new Error("Expected a rendered toast message");
  render(<>{message}</>);
  expect(screen.getByText("הפרויקט נשמר")).toHaveAttribute("dir", "auto");
});
