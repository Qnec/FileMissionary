/**
 * @fileoverview Object-oriented Adapter / Wrapper hierarchy for executing, monitoring,
 * and cancelling local CLI subprocesses (`yt-dlp`, `FFmpeg`, `ImageMagick`).
 *
 * Software Design Patterns Implemented:
 * - **Adapter / Wrapper Pattern:** `CliToolAdapter` unifies three heterogeneous third-party
 *   command-line binaries behind a single asynchronous TypeScript execution contract.
 * - **Template Method & Polymorphism:** `CliToolAdapter.execute()` coordinates binary
 *   verification, directory permission checks, process spawning, live progress parsing, and
 *   cancellation, while delegating tool-specific hooks (`createProgressParser`,
 *   `extractOutputPath`, `formatDiagnosticError`) to concrete subclasses.
 * - **Observer / Event-Driven Pattern:** Streams parsed `ToolProgress` events to IPC listeners.
 */

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import {
  type BaseProgressParser,
  FfmpegProgressParser,
  ImageMagickProgressParser,
  YtDlpProgressParser
} from "./progress-parser";
import type { ProcessResult, ToolId, ToolProgress, ToolStatus } from "./shared";
import { getToolStatuses } from "./tool-manager";

const execFileAsync = promisify(execFile);

/** Callback signature invoked whenever a running subprocess emits a parsed progress update. */
export type ProgressListener = (progress: ToolProgress) => void;

/** Internal tracking record for an active child process so Emergency Stop can abort it cleanly. */
interface ActiveJobHandle {
  child: ChildProcess;
  cancelled: boolean;
}

/**
 * Terminates a spawned CLI subprocess and all of its descendant helper processes.
 *
 * Platform Note:
 * On Windows, `yt-dlp.exe` frequently spawns child `deno.exe` (JS challenge solver) or
 * `ffmpeg.exe` (stream muxer) processes; calling `child.kill()` alone can leave orphan
 * children writing to disk. Invoking `taskkill.exe /PID <pid> /T /F` terminates the entire
 * process tree atomically. On macOS/POSIX, `SIGTERM` is sent first with a `400ms` `SIGKILL` backstop.
 */
export function terminateProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null) return;
  if (process.platform === "win32" && typeof child.pid === "number") {
    try {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore"
      });
      killer.on("error", () => {
        try { child.kill(); } catch { /* process already exited */ }
      });
      killer.unref();
    } catch {
      try { child.kill(); } catch { /* process already exited */ }
    }
    return;
  }

  try {
    child.kill("SIGTERM");
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null) {
        try { child.kill("SIGKILL"); } catch { /* process already exited */ }
      }
    }, 400);
    forceTimer.unref();
  } catch {
    // Process already exited prior to signal delivery.
  }
}

/**
 * Abstract Adapter / Wrapper base class encapsulating OS binary lookup, writable
 * output-directory validation, child-process execution, process-tree cancellation,
 * and live stdout/stderr progress streaming.
 */
export abstract class CliToolAdapter {
  /** Discriminated identifier of the wrapped CLI utility. */
  abstract readonly toolId: ToolId;

  /** Tracks currently running child processes for Emergency Stop cancellation. */
  private readonly activeJobs = new Set<ActiveJobHandle>();

  /** Factory hook returning the tool-specific `BaseProgressParser` subclass. */
  abstract createProgressParser(): BaseProgressParser;

  /** Queries current installation status and executable path from `tool-manager`. */
  getStatus(): ToolStatus | undefined {
    return getToolStatuses().find((tool) => tool.id === this.toolId);
  }

  /** Number of currently running subprocesses managed by this adapter instance. */
  get activeJobCount(): number {
    return this.activeJobs.size;
  }

  /**
   * Immediately terminates all in-flight subprocesses owned by this adapter.
   * @returns `true` if at least one running job was signalled to stop; otherwise `false`.
   */
  cancelActive(): boolean {
    if (this.activeJobs.size === 0) return false;
    for (const job of this.activeJobs) {
      job.cancelled = true;
      terminateProcessTree(job.child);
    }
    return true;
  }

  /**
   * Resolves the verified binary path on disk or throws an explicit diagnostic error (`TC11`).
   * @throws {Error} If the binary is missing or not installed.
   */
  protected resolveVerifiedExecutable(): string {
    const status = this.getStatus();
    if (!status || !status.installed || !existsSync(status.executablePath)) {
      throw new Error(`${this.toolId} is not installed.`);
    }
    return status.executablePath;
  }

  /**
   * Validates that `cwd` (when supplied) exists, is a directory, and is writable by the user (`TC10`).
   * @throws {Error} If the directory does not exist or lacks write permissions.
   */
  protected validateWorkingDirectory(cwd?: string): void {
    if (!cwd) return;
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new Error("The selected output directory is not valid.");
    }
    try {
      accessSync(cwd, constants.W_OK);
    } catch {
      throw new Error("The selected output directory is not writable.");
    }
  }

  /** Optional hook allowing subclasses (such as `YtDlpAdapter`) to extract final output paths from stdout. */
  protected extractOutputPath(stdout: string): string | undefined {
    void stdout;
    return undefined;
  }

  /**
   * Extracts a concise, human-readable diagnostic summary from verbose CLI `stderr` logs
   * so error banners surface actionable failure causes instead of raw stack dumps (`TC9`).
   */
  formatDiagnosticError(stderr: string, exitCode: number): string {
    const lines = stderr
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const prioritized = [...lines]
      .reverse()
      .find((line) => /\b(error|invalid|unsupported|failed|denied|unable)\b/i.test(line));
    const summary = prioritized ?? lines[lines.length - 1];
    return summary || `${this.toolId} exited with code ${exitCode}.`;
  }

  /**
   * Spawns the underlying CLI binary without a shell (`windowsHide: true`), streams live
   * progress updates through `onProgress`, and resolves a structured `ProcessResult`.
   */
  async execute(args: string[], cwd?: string, onProgress?: ProgressListener): Promise<ProcessResult> {
    const executablePath = this.resolveVerifiedExecutable();
    this.validateWorkingDirectory(cwd);

    return new Promise<ProcessResult>((resolve, reject) => {
      const child = spawn(executablePath, args, {
        cwd,
        windowsHide: true
      });
      const job: ActiveJobHandle = { child, cancelled: false };
      this.activeJobs.add(job);

      let stdout = "";
      let stderr = "";
      const stdoutParser = this.createProgressParser();
      const stderrParser = this.createProgressParser();
      const emit = (updates: ToolProgress[]) => {
        if (!onProgress || job.cancelled) return;
        for (const progress of updates) {
          onProgress(progress);
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        stdout += text;
        emit(stdoutParser.push(text));
      });
      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        stderr += text;
        emit(stderrParser.push(text));
      });
      child.on("error", (err) => {
        this.activeJobs.delete(job);
        if (job.cancelled) {
          resolve({ code: -1, stdout, stderr, cancelled: true });
          return;
        }
        reject(err);
      });
      child.on("close", (code) => {
        this.activeJobs.delete(job);
        if (job.cancelled) {
          resolve({
            code: code ?? -1,
            stdout,
            stderr,
            cancelled: true
          });
          return;
        }
        // Flush any trailing partial line remaining in the parsers before finalizing.
        emit(stdoutParser.push("\n"));
        emit(stderrParser.push("\n"));
        const exitCode = code ?? -1;
        const normalizedStderr = exitCode !== 0 && !stderr.trim()
          ? this.formatDiagnosticError(stderr, exitCode)
          : stderr;
        resolve({
          code: exitCode,
          stdout,
          stderr: normalizedStderr,
          outputPath: this.extractOutputPath(stdout),
          cancelled: false
        });
      });
    });
  }
}

/**
 * Concrete Adapter wrapping `yt-dlp` for single-video, audio-only, and batch playlist downloads.
 * Automatically enables remote `yt-dlp-ejs` YouTube JS challenge solver updates (`ejs:github`)
 * with transparent fallback for older system `yt-dlp` installations.
 */
export class YtDlpAdapter extends CliToolAdapter {
  readonly toolId: ToolId = "yt-dlp";

  createProgressParser(): BaseProgressParser {
    return new YtDlpProgressParser();
  }

  /** Prepends `--remote-components ejs:github` unless caller flags already configure remote components. */
  withRemoteChallengeSolver(args: string[]): string[] {
    if (args.includes("--remote-components") || args.includes("--no-remote-components")) {
      return args;
    }
    return ["--remote-components", "ejs:github", ...args];
  }

  override formatDiagnosticError(stderr: string, exitCode: number): string {
    const base = super.formatDiagnosticError(stderr, exitCode);
    if (/\[jsc\].*Error solving/i.test(stderr)) {
      return `${base} (Open Toolchain -> click Update on yt-dlp to refresh YouTube JS challenge support.)`;
    }
    return base;
  }

  override async execute(args: string[], cwd?: string, onProgress?: ProgressListener): Promise<ProcessResult> {
    const enhancedArgs = this.withRemoteChallengeSolver(args);
    const result = await super.execute(enhancedArgs, cwd, onProgress);
    // Legacy fallback: pre-2025.11 yt-dlp builds predate `--remote-components`.
    if (!result.cancelled && result.code !== 0 && /no such option:\s*--remote-components/i.test(result.stderr)) {
      return super.execute(args, cwd, onProgress);
    }
    return result;
  }

  protected override extractOutputPath(stdout: string): string | undefined {
    // `--print after_move:filepath` causes yt-dlp to emit the final destination path as a non-bracketed line.
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("["))
      .pop();
  }
}

/**
 * Concrete Adapter wrapping `FFmpeg` for offline video/audio transcoding, stream-copy remuxing,
 * audio track extraction, and runtime hardware/software encoder capability probing.
 */
export class FfmpegAdapter extends CliToolAdapter {
  readonly toolId: ToolId = "ffmpeg";

  createProgressParser(): BaseProgressParser {
    return new FfmpegProgressParser();
  }

  /**
   * Queries `ffmpeg -hide_banner -encoders` and filters `candidates` down to encoders
   * compiled into and supported by the user's installed FFmpeg binary.
   */
  async detectEncoders(candidates: string[]): Promise<string[]> {
    const status = this.getStatus();
    if (!status?.installed || !existsSync(status.executablePath)) return [];
    const result = await execFileAsync(status.executablePath, ["-hide_banner", "-encoders"]);
    return candidates.filter((encoder) => new RegExp(`(?:^|\\s)${encoder}(?:\\s|$)`, "m").test(result.stdout));
  }
}

/**
 * Concrete Adapter wrapping `ImageMagick` (`magick`) for single and sequential batch
 * local image conversions (PNG, JPG/JPEG, WebP, TIFF, and HEIC inputs).
 */
export class ImageMagickAdapter extends CliToolAdapter {
  readonly toolId: ToolId = "imagemagick";

  createProgressParser(): BaseProgressParser {
    return new ImageMagickProgressParser();
  }
}

// Singleton adapter registry shared across IPC invocations so active jobs can be cancelled globally.
const ytDlpAdapter = new YtDlpAdapter();
const ffmpegAdapter = new FfmpegAdapter();
const imageMagickAdapter = new ImageMagickAdapter();

const adapters: Record<ToolId, CliToolAdapter> = {
  "yt-dlp": ytDlpAdapter,
  ffmpeg: ffmpegAdapter,
  imagemagick: imageMagickAdapter
};

/** Polymorphic lookup returning the `CliToolAdapter` subclass instance for `tool`. */
export function getToolAdapter(tool: ToolId): CliToolAdapter {
  return adapters[tool];
}

/** Returns the singleton `FfmpegAdapter` for encoder capability probing. */
export function getFfmpegAdapter(): FfmpegAdapter {
  return ffmpegAdapter;
}

/**
 * Emergency Stop handler invoked by `tools:cancel`: immediately terminates all running
 * child processes across `yt-dlp`, `FFmpeg`, and `ImageMagick`.
 */
export function cancelAllActiveTools(): boolean {
  let cancelledAny = false;
  for (const adapter of Object.values(adapters)) {
    if (adapter.cancelActive()) {
      cancelledAny = true;
    }
  }
  return cancelledAny;
}
