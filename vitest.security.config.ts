import { defineConfig } from "vitest/config";
import path from "path";

// Integration suite: real HTTP against the published QA unit.
// Node environment on purpose — jsdom's fetch/AbortSignal break real requests
// ("Expected signal to be an instance of AbortSignal").
export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    setupFiles: [],
    include: ["src/test/security-*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
