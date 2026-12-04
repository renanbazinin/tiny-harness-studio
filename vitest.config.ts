import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    // GitHub's shared runners are slower per core than a developer machine: on CI, a test without
    // its own timeout gets 15 s instead of 5 s before it counts as stuck. No check is loosened.
    testTimeout: process.env.CI ? 15_000 : 5_000,
  },
});
