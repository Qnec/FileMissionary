/**
 * @fileoverview Vitest automated unit test runner configuration.
 * Discovers colocated `*.test.ts` suites under `src/` (exercising both `src/` and `electron/` modules).
 */

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"]
  }
});
