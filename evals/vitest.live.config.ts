import { defineConfig } from "vitest/config";
import config from "../vitest.config";

export default defineConfig({
  ...config,
  test: {
    ...config.test,
    include: ["evals/provider.live.ts"],
    fileParallelism: false,
    testTimeout: 45 * 60_000,
  },
});
