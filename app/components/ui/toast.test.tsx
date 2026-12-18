// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { toast } from "sonner";
import { showToast } from "./toast";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

it.each(["info", "success", "error"] as const)("sends the %s message through the accessible toaster", (tone) => {
  showToast("הפרויקט נשמר", tone, { description: "Check Projects", id: "saved" });
  const options = vi.mocked(toast[tone]).mock.calls.at(-1)?.[1];
  expect(options?.id).toBe("saved");
  expect(options?.className).toContain("tt-toast");
  const message = vi.mocked(toast[tone]).mock.calls.at(-1)?.[0];
  if (typeof message === "function") throw new Error("Expected a rendered toast message");
  const description = options?.description;
  if (typeof description === "function") throw new Error("Expected a rendered description");
  render(<>{message}{description}</>);
  expect(screen.getByText("Check Projects")).toHaveAttribute("dir", "auto");
  expect(screen.getByText("הפרויקט נשמר")).toHaveAttribute("dir", "auto");
});
