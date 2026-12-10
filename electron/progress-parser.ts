/**
 * @fileoverview Stateful, line-buffered CLI output progress parsers for `yt-dlp`,
 * `FFmpeg`, and `ImageMagick`.
 *
 * Design Pattern & OOD Structure:
 * - **Encapsulation & Abstraction:** `BaseProgressParser` hides arbitrary OS pipe chunk
 *   boundaries (`\r`, `\n`, `\r\n` split mid-token) behind a uniform `ProgressParser.push()` API.
 * - **Inheritance & Polymorphism:** Concrete subclasses (`YtDlpProgressParser`,
 *   `FfmpegProgressParser`, `ImageMagickProgressParser`) override `parseLine()` to translate
 *   disparate CLI telemetry formats into normalized `ToolProgress` events.
 */

import type { ToolId, ToolProgress } from "./shared";

/** Clamps a raw numeric percentage into `[0, 100]` rounded to one decimal place. */
function clampPercentValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

/**
 * Parses an FFmpeg `HH:MM:SS.xx` timestamp token into total elapsed seconds.
 * @param timestamp Raw timestamp string (e.g., `"01:02:03.50"`).
 * @returns Total seconds as a floating-point number, or `null` if malformed.
 */
export function parseTimestampSeconds(timestamp: string): number | null {
  const match = timestamp.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * Formats a duration in seconds into compact `MM:SS` or `H:MM:SS` notation for UI readouts.
 * @param totalSeconds Non-negative duration in seconds.
 */
export function formatDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** Unified streaming parser contract consumed by `CliToolAdapter.execute()`. */
export interface ProgressParser {
  /** Identifies which CLI tool's output grammar this parser handles. */
  readonly toolId: ToolId;
  /** Ingests an arbitrary UTF-8 stdout/stderr chunk and returns zero or more parsed progress updates. */
  push(chunk: string): ToolProgress[];
}

/**
 * Abstract base class encapsulating chunked `stdout`/`stderr` line buffering across
 * all wrapped CLI media engines.
 *
 * Note: CLI tools frequently overwrite terminal status lines using carriage returns (`\r`)
 * rather than newlines (`\n`), and Node.js stream `data` events can split a status line
 * across two buffers. `push()` retains the trailing partial fragment in `remainder` until
 * the next delimiter arrives.
 */
export abstract class BaseProgressParser implements ProgressParser {
  abstract readonly toolId: ToolId;
  private remainder = "";

  push(chunk: string): ToolProgress[] {
    const combined = this.remainder + chunk;
    const lines = combined.split(/\r\n|\r|\n/);
    this.remainder = lines.pop() ?? "";
    const updates: ToolProgress[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const parsed = this.parseLine(line);
      if (parsed) updates.push(parsed);
    }
    return updates;
  }

  /** Helper available to subclasses to bound computed percentages safely to `[0, 100]`. */
  protected clampPercent(value: number): number {
    return clampPercentValue(value);
  }

  /** Hook implemented by each tool subclass to interpret a single complete trimmed CLI line. */
  protected abstract parseLine(line: string): ToolProgress | null;
}

/**
 * Parses `yt-dlp` `--newline` status output for both single-video and multi-item
 * playlist downloads, including transfer size, speed, ETA, and FFmpeg post-processing stages.
 */
export class YtDlpProgressParser extends BaseProgressParser {
  readonly toolId: ToolId = "yt-dlp";
  /** Tracks `[download] Downloading item X of Y` state so playlist percentages scale across the full queue. */
  private playlistPosition: { current: number; total: number } | null = null;

  protected parseLine(line: string): ToolProgress | null {
    // 1. Detect playlist item transitions: "[download] Downloading item 2 of 4"
    const playlistMatch = line.match(/^\[download\]\s+Downloading\s+(?:item|video)\s+(\d+)\s+of\s+(\d+)/i);
    if (playlistMatch) {
      const current = Number(playlistMatch[1]);
      const total = Number(playlistMatch[2]);
      if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
        this.playlistPosition = { current, total };
        const percent = total > 1 ? this.clampPercent(((current - 1) / total) * 100) : null;
        return {
          percent,
          stage: total > 1 ? `Item ${current}/${total} · Preparing` : "Preparing",
          detail: `Downloading item ${current} of ${total}`,
          message: line
        };
      }
    }

    // 2. Parse active transfer progress: "[download]  42.3% of 50.12MiB at 3.45MiB/s ETA 00:08"
    const downloadMatch = line.match(
      /^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([^\s]+)(?:\s+in\s+([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/
    );
    if (downloadMatch) {
      const itemPercent = this.clampPercent(Number(downloadMatch[1]));
      const size = downloadMatch[2];
      const speed = downloadMatch[4];
      const eta = downloadMatch[5];
      const parts = [size];
      if (speed) parts.push(speed);
      if (eta && eta !== "Unknown") parts.push(`ETA ${eta}`);

      const pos = this.playlistPosition;
      const isMultiPlaylist = pos !== null && pos.total > 1;
      // Scale item progress into the overall playlist [0, 100] range when downloading multiple items.
      const percent = isMultiPlaylist
        ? this.clampPercent((((pos.current - 1) + itemPercent / 100) / pos.total) * 100)
        : itemPercent;
      const baseStage = itemPercent >= 100 ? "Downloaded" : "Downloading";
      return {
        percent,
        stage: isMultiPlaylist ? `Item ${pos.current}/${pos.total} · ${baseStage}` : baseStage,
        detail: parts.join(" · "),
        message: line
      };
    }

    // 3. Detect FFmpeg muxing, audio extraction, or container fixup post-processing lines.
    if (/^\[(Merger|ExtractAudio|VideoRemuxer|VideoConvertor|Fixup[^\]]*)\]/i.test(line)) {
      const pos = this.playlistPosition;
      const isMultiPlaylist = pos !== null && pos.total > 1;
      return {
        percent: null,
        stage: isMultiPlaylist ? `Item ${pos.current}/${pos.total} · Post-processing` : "Post-processing",
        detail: line.replace(/^\[[^\]]+\]\s*/, ""),
        message: line
      };
    }

    // 4. Surface initial extractor metadata negotiation lines as an indeterminate Preparing stage.
    if (/^\[(youtube(?::tab)?|info|download)\]/i.test(line)) {
      return {
        percent: null,
        stage: "Preparing",
        detail: line.replace(/^\[[^\]]+\]\s*/, ""),
        message: line
      };
    }

    return null;
  }
}

/**
 * Parses FFmpeg `stderr` output by capturing input `Duration: HH:MM:SS.xx` headers
 * and dividing subsequent `time=HH:MM:SS.xx` encoding status lines to compute percentages and ETAs.
 */
export class FfmpegProgressParser extends BaseProgressParser {
  readonly toolId: ToolId = "ffmpeg";
  private durationSeconds: number | null = null;

  protected parseLine(line: string): ToolProgress | null {
    // Capture total media duration from FFmpeg's input stream probe header.
    const durationMatch = line.match(/Duration:\s*(\d+:\d{2}:\d{2}(?:\.\d+)?)/);
    if (durationMatch) {
      const parsed = parseTimestampSeconds(durationMatch[1]);
      if (parsed && parsed > 0) {
        // Retain the longest stream duration when multiple input tracks exist.
        this.durationSeconds = this.durationSeconds ? Math.max(this.durationSeconds, parsed) : parsed;
      }
      return {
        percent: 0,
        stage: "Inspecting media",
        detail: this.durationSeconds ? `Duration ${formatDuration(this.durationSeconds)}` : undefined,
        message: line
      };
    }

    // Parse periodic FFmpeg transcode telemetry: "frame= 600 ... time=00:00:25.00 bitrate=335.5kbits/s speed=2.5x"
    const timeMatch = line.match(/time=(\d+:\d{2}:\d{2}(?:\.\d+)?)/);
    if (timeMatch) {
      const currentSeconds = parseTimestampSeconds(timeMatch[1]);
      if (currentSeconds === null) return null;

      const speedMatch = line.match(/speed=\s*(\d+(?:\.\d+)?)x/);
      const speed = speedMatch ? Number(speedMatch[1]) : null;
      const bitrateMatch = line.match(/bitrate=\s*([^\s]+)/);
      // Fall back to indeterminate progress (`null`) when input duration was reported as "N/A".
      const percent = this.durationSeconds && this.durationSeconds > 0
        ? this.clampPercent((currentSeconds / this.durationSeconds) * 100)
        : null;

      const parts = [
        this.durationSeconds
          ? `${formatDuration(currentSeconds)} / ${formatDuration(this.durationSeconds)}`
          : formatDuration(currentSeconds)
      ];
      if (speed && speed > 0) {
        parts.push(`${speed}x`);
        if (this.durationSeconds && this.durationSeconds > currentSeconds) {
          parts.push(`ETA ${formatDuration((durationSecondsRemaining(this.durationSeconds, currentSeconds)) / speed)}`);
        }
      }
      if (bitrateMatch && bitrateMatch[1] !== "N/A") {
        parts.push(bitrateMatch[1]);
      }

      return {
        percent,
        stage: "Encoding",
        detail: parts.join(" · "),
        message: line
      };
    }

    return null;
  }
}

/** Computes remaining encode duration safely (>= 0). */
function durationSecondsRemaining(total: number, current: number): number {
  return Math.max(0, total - current);
}

/**
 * Parses ImageMagick `-monitor` output lines (`Load/Image/...` and `Save/Image/...`),
 * mapping the load pass to `0–50%` and the encode/save pass to `50–100%` for smooth progress bars.
 */
export class ImageMagickProgressParser extends BaseProgressParser {
  readonly toolId: ToolId = "imagemagick";
  /** Deduplicates identical integer percentage scanline events emitted on high-resolution images. */
  private lastImagePercent = -1;

  protected parseLine(line: string): ToolProgress | null {
    const monitorMatch = line.match(/^(Load|Save|Mogrify)\/Image\/[^:]+:\s*\d+\s+of\s+\d+,\s*(\d+(?:\.\d+)?)%/i);
    if (monitorMatch) {
      const phase = monitorMatch[1].toLowerCase();
      const rawPercent = this.clampPercent(Number(monitorMatch[2]));
      const percent = phase === "load"
        ? this.clampPercent(rawPercent * 0.5)
        : phase === "save"
          ? this.clampPercent(50 + rawPercent * 0.5)
          : rawPercent;

      const rounded = Math.round(percent);
      if (rounded === this.lastImagePercent) return null;
      this.lastImagePercent = rounded;

      return {
        percent,
        stage: phase === "load" ? "Loading image" : phase === "save" ? "Saving image" : "Processing image",
        detail: `${rounded}%`,
        message: line
      };
    }

    const genericPercent = line.match(/(\d+(?:\.\d+)?)%/);
    if (genericPercent) {
      return {
        percent: this.clampPercent(Number(genericPercent[1])),
        stage: "Processing",
        message: line
      };
    }

    return null;
  }
}

/**
 * Polymorphic factory returning the concrete `BaseProgressParser` subclass for `tool`.
 * @param tool Identifier of the CLI tool being spawned.
 */
export function createProgressParser(tool: ToolId): BaseProgressParser {
  switch (tool) {
    case "yt-dlp":
      return new YtDlpProgressParser();
    case "ffmpeg":
      return new FfmpegProgressParser();
    case "imagemagick":
      return new ImageMagickProgressParser();
  }
}
