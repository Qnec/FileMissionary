import type { ToolId, ToolProgress } from "./shared";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

/** Parses an FFmpeg timestamp (HH:MM:SS.xx) into total seconds. */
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

/** Formats seconds into M:SS or H:MM:SS for progress readouts. */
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

export interface ProgressParser {
  push(chunk: string): ToolProgress[];
}

function parseYtDlpLine(line: string): ToolProgress | null {
  const downloadMatch = line.match(/^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([^\s]+)(?:\s+in\s+([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/);
  if (downloadMatch) {
    const percent = clampPercent(Number(downloadMatch[1]));
    const size = downloadMatch[2];
    const speed = downloadMatch[4];
    const eta = downloadMatch[5];
    const parts = [size];
    if (speed) parts.push(speed);
    if (eta && eta !== "Unknown") parts.push(`ETA ${eta}`);
    return {
      percent,
      stage: percent >= 100 ? "Downloaded" : "Downloading",
      detail: parts.join(" · "),
      message: line
    };
  }

  if (/^\[(Merger|ExtractAudio|VideoRemuxer|VideoConvertor|Fixup[^\]]*)\]/i.test(line)) {
    return {
      percent: null,
      stage: "Post-processing",
      detail: line.replace(/^\[[^\]]+\]\s*/, ""),
      message: line
    };
  }

  if (/^\[(youtube|info|download)\]/i.test(line)) {
    return {
      percent: null,
      stage: "Preparing",
      detail: line.replace(/^\[[^\]]+\]\s*/, ""),
      message: line
    };
  }

  return null;
}

/** Creates a stateful line-buffered CLI progress parser for yt-dlp, FFmpeg, or ImageMagick. */
export function createProgressParser(tool: ToolId): ProgressParser {
  let remainder = "";
  let durationSeconds: number | null = null;
  let lastImagePercent = -1;

  function parseLine(rawLine: string): ToolProgress | null {
    const line = rawLine.trim();
    if (!line) return null;

    if (tool === "yt-dlp") {
      return parseYtDlpLine(line);
    }

    if (tool === "ffmpeg") {
      const durationMatch = line.match(/Duration:\s*(\d+:\d{2}:\d{2}(?:\.\d+)?)/);
      if (durationMatch) {
        const parsed = parseTimestampSeconds(durationMatch[1]);
        if (parsed && parsed > 0) {
          durationSeconds = durationSeconds ? Math.max(durationSeconds, parsed) : parsed;
        }
        return {
          percent: 0,
          stage: "Inspecting media",
          detail: durationSeconds ? `Duration ${formatDuration(durationSeconds)}` : undefined,
          message: line
        };
      }

      const timeMatch = line.match(/time=(\d+:\d{2}:\d{2}(?:\.\d+)?)/);
      if (timeMatch) {
        const currentSeconds = parseTimestampSeconds(timeMatch[1]);
        if (currentSeconds === null) return null;

        const speedMatch = line.match(/speed=\s*(\d+(?:\.\d+)?)x/);
        const speed = speedMatch ? Number(speedMatch[1]) : null;
        const bitrateMatch = line.match(/bitrate=\s*([^\s]+)/);
        const percent = durationSeconds && durationSeconds > 0
          ? clampPercent((currentSeconds / durationSeconds) * 100)
          : null;

        const parts = [
          durationSeconds
            ? `${formatDuration(currentSeconds)} / ${formatDuration(durationSeconds)}`
            : formatDuration(currentSeconds)
        ];
        if (speed && speed > 0) {
          parts.push(`${speed}x`);
          if (durationSeconds && durationSeconds > currentSeconds) {
            parts.push(`ETA ${formatDuration((durationSeconds - currentSeconds) / speed)}`);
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

    // ImageMagick (-monitor) emits Load/Image (0-50%) followed by Save/Image (50-100%).
    const monitorMatch = line.match(/^(Load|Save|Mogrify)\/Image\/[^:]+:\s*\d+\s+of\s+\d+,\s*(\d+(?:\.\d+)?)%/i);
    if (monitorMatch) {
      const phase = monitorMatch[1].toLowerCase();
      const rawPercent = clampPercent(Number(monitorMatch[2]));
      const percent = phase === "load"
        ? clampPercent(rawPercent * 0.5)
        : phase === "save"
          ? clampPercent(50 + rawPercent * 0.5)
          : rawPercent;

      const rounded = Math.round(percent);
      if (rounded === lastImagePercent) return null;
      lastImagePercent = rounded;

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
        percent: clampPercent(Number(genericPercent[1])),
        stage: "Processing",
        message: line
      };
    }

    return null;
  }

  return {
    push(chunk: string): ToolProgress[] {
      const combined = remainder + chunk;
      const lines = combined.split(/\r\n|\r|\n/);
      remainder = lines.pop() ?? "";
      const updates: ToolProgress[] = [];
      for (const line of lines) {
        const parsed = parseLine(line);
        if (parsed) updates.push(parsed);
      }
      return updates;
    }
  };
}
