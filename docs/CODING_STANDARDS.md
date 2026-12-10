# FileMissionary — Coding Standards & Conventions

**Created:** November 11, 2026  
**Team:** FileMissionary (Anthony Li, Hao Chen, Jason Lowell, Nathaniel Viana, Tony Jiang)

These coding standards govern all TypeScript, React, and Electron code contributed to `FileMissionary`. Automated enforcement is configured through `tsconfig.json`, `tsconfig.electron.json`, and `eslint.config.mjs` and verified via `npm test`.

---

## 1. File & Directory Organization

- **`electron/`** — Node.js / Electron main-process modules, context-isolated preload bridge (`preload.ts`), shared IPC contracts (`shared.ts`), CLI adapters (`tool-adapter.ts`), progress parsers (`progress-parser.ts`), and binary resolution (`tool-manager.ts`).
- **`src/`** — React renderer components (`main.tsx`), pure argument/path builders (`conversion-args.ts`, `media-paths.ts`), stylesheet (`style.css`), and colocated Vitest unit tests (`*.test.ts`).
- **`docs/`** — Team governance (`TEAM_AGREEMENT.md`) and engineering standards (`CODING_STANDARDS.md`).
- **File Naming:** Use `kebab-case.ts` for TypeScript modules and `kebab-case.test.ts` for Vitest test suites.

---

## 2. Naming Conventions

- **Classes, Interfaces, and Type Aliases (`PascalCase`):**
  - Abstract base classes and subclasses: `CliToolAdapter`, `YtDlpAdapter`, `FfmpegAdapter`, `ImageMagickAdapter`, `BaseProgressParser`, `YtDlpProgressParser`, `FfmpegProgressParser`, `ImageMagickProgressParser`.
  - Shared data contracts and React component props: `ToolStatus`, `ToolCommand`, `ToolProgress`, `ProcessResult`, `QualitySliderProps`.
- **Functions, Methods, and Variables (`camelCase`):**
  - Use verb-first names for actions and builders (`buildDownloadArgs`, `buildVideoConvertArgs`, `createProgressParser`, `resolveExecutable`, `ensureStorage`).
  - Use `is*` / `has*` / `will*` prefixes for boolean predicates (`isLossyImageFormat`, `isAudioOnlyFormat`, `hasPlaylistParam`, `willStreamCopyVideo`).
- **Module-Level Constants (`UPPER_SNAKE_CASE`):**
  - Immutable configuration tables and limits: `IMAGE_FORMATS`, `VIDEO_FORMATS`, `MAX_VIDEO_BITRATE_KBPS`, `THIRD_PARTY_NOTICES`.

---

## 3. TypeScript & Linting Rules

- **Strict Compiler Mode:** `"strict": true` is enabled in both `tsconfig.json` and `tsconfig.electron.json`. All code must compile cleanly under `npm run typecheck` (`tsc --noEmit`).
- **No `any`:** `@typescript-eslint/no-explicit-any` is set to `"error"` in `eslint.config.mjs`. Use explicit interfaces, discriminated unions (`ToolId`), or `unknown` with runtime type narrowing.
- **Explicit Type Imports:** `@typescript-eslint/consistent-type-imports` is set to `"error"`. Always use `import type { ... }` when importing types across modules.
- **Process Isolation:** Renderer code in `src/` must never import `node:*` or `electron` runtime modules directly; all OS and subprocess operations must cross the typed `window.missionary` preload bridge.

---

## 4. Formatting & Commenting Conventions

- **Indentation & Quotes:** 2-space indentation, semicolons required, double quotes (`"..."`) for TypeScript/JSX string literals.
- **Documentation Comments (`/** ... */`):** Add concise JSDoc comments on exported classes, interfaces, and helper functions explaining *contract and intent* rather than restating syntax.
- **Inline Comments (`// ...`):** Reserve inline comments for non-obvious platform behavior (e.g., macOS GUI `PATH` lookup, FFmpeg codec compatibility rules, or security boundaries).

---

## 5. Testing & Pull Request Standards

- Every CLI flag builder, path helper, adapter, or output parser change must include unit tests in `src/*.test.ts`.
- Run `npm test` locally before opening or merging a Pull Request.
- Per `docs/TEAM_AGREEMENT.md`, direct pushes to `main` are prohibited; changes require a Pull Request reviewed by at least one teammate.
