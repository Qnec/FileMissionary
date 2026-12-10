/**
 * @fileoverview Vite bundler configuration for the React renderer (`src/` -> `dist-renderer/`).
 * Uses `base: "./"` so packaged Electron builds loading `dist-renderer/index.html` over the
 * `file://` protocol resolve bundled JS/CSS assets via relative paths.
 */

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { outDir: "dist-renderer" }
});
