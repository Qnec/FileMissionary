/**
 * @fileoverview Shared TypeScript IPC contracts between the Electron main process
 * (`electron/`) and the sandboxed React renderer (`src/`).
 *
 * Centralizing these interfaces ensures end-to-end compile-time type safety across
 * the context-isolated `window.missionary` preload bridge without exposing any
 * Node.js runtime modules to the renderer bundle.
 */

/** Discriminated identifier union for the three wrapped local CLI media engines. */
export type ToolId = "yt-dlp" | "ffmpeg" | "imagemagick";

/**
 * Discovery, licensing, and installation metadata reported to the renderer's
 * Toolchain panel for a single external CLI utility.
 */
export interface ToolStatus {
  /** Canonical tool identifier used across IPC commands and adapters. */
  id: ToolId;
  /** Human-readable display title rendered on the Toolchain card. */
  label: string;
  /** Pinned or release-channel label describing the expected binary version. */
  version: string;
  /** True when a verified, executable binary was resolved locally or on system PATH. */
  installed: boolean;
  /** Resolved absolute path to the binary (or target local install path if missing). */
  executablePath: string;
  /** SPDX / open-source license summary displayed for license compliance. */
  license: string;
  /** Upstream project homepage URL linked from the Toolchain card. */
  source: string;
  /** Contextual status message (e.g., detected Homebrew path or install guidance). */
  note: string;
}

/**
 * Structured subprocess execution request sent from the renderer to the main process.
 * Arguments are passed as a pre-tokenized array (`spawn` without a shell) to prevent
 * command-injection vulnerabilities on arbitrary file paths or URLs.
 */
export interface ToolCommand {
  /** Target backend CLI engine to invoke. */
  tool: ToolId;
  /** Pre-sanitized CLI flag and operand array (never concatenated into a shell string). */
  args: string[];
  /** Optional working directory validated for existence and write access before spawn. */
  cwd?: string;
}

/**
 * Normalized progress event streamed over the `tools:progress` IPC channel as a
 * child process emits chunked `stdout` or `stderr` updates.
 */
export interface ToolProgress {
  /** Clamped completion percentage in `[0, 100]`, or `null` when indeterminate. */
  percent: number | null;
  /** Raw trimmed CLI output line for fallback diagnostics. */
  message: string;
  /** Short human-readable phase label (e.g., `"Downloading"`, `"Encoding"`, `"Saving image"`). */
  stage?: string;
  /** Secondary telemetry readout (e.g., transfer speed, ETA, bitrate, or duration). */
  detail?: string;
}

/**
 * Final outcome returned once a spawned CLI subprocess terminates or is cancelled.
 */
export interface ProcessResult {
  /** Operating-system process exit code (`0` indicates success; `-1` if signal-killed). */
  code: number;
  /** Complete captured standard output text. */
  stdout: string;
  /** Complete captured standard error text (or synthesized diagnostic summary on failure). */
  stderr: string;
  /** Resolved output file path when reported by the tool (e.g., `yt-dlp` `--print after_move:filepath`). */
  outputPath?: string;
  /** True when execution was intentionally aborted via the Emergency Stop (`tools:cancel`) action. */
  cancelled?: boolean;
}
