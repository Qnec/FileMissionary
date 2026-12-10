/**
 * @fileoverview ESLint v9 flat configuration enforcing TypeScript strictness and import hygiene
 * across both the Electron main process (`electron/`) and React renderer (`src/`).
 */

import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Exclude generated build artifacts, packaged installers, and third-party dependencies.
    ignores: ["dist-electron/**", "dist-renderer/**", "release/**", "node_modules/**"]
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      // Disallow implicit/explicit `any` so IPC and CLI contracts remain strictly typed.
      "@typescript-eslint/no-explicit-any": "error",
      // Enforce `import type` for type-only imports to keep compiled bundles clean.
      "@typescript-eslint/consistent-type-imports": "error"
    }
  }
);
