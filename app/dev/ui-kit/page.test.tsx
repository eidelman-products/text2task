import { afterEach, expect, it, vi } from "vitest";
import UiKitPage from "./page";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

afterEach(() => vi.unstubAllEnvs());

it.each([
  ["production", "production", false],
  ["production", "development", false],
  [undefined, "production", false],
  ["preview", "production", true],
  [undefined, "development", true],
] as const)("guards the UI kit for Vercel %s in Node %s", async (deployment, mode, allowed) => {
  vi.stubEnv("VERCEL_ENV", deployment);
  vi.stubEnv("NODE_ENV", mode);
  if (allowed) await expect(UiKitPage()).resolves.toBeTruthy();
  else await expect(UiKitPage()).rejects.toThrow("NEXT_NOT_FOUND");
});
