import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Integration tests share one live Postgres DB and truncate tables in
    // beforeEach; running test files in parallel races those truncations
    // against other files' assertions. Small suite, so serial is cheap.
    fileParallelism: false,
  },
});
