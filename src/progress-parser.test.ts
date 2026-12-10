/**
 * @fileoverview Unit test suite for the object-oriented CLI progress parser hierarchy
 * (`electron/progress-parser.ts`).
 *
 * Verifies polymorphic `BaseProgressParser` instantiation, mid-token chunk buffering (`\r` / `\n`),
 * `yt-dlp` single and playlist progress scaling (`TC2`, `TC13`), FFmpeg duration/time percentage
 * computation (`TC4`, `TC12`), and ImageMagick `-monitor` load/save normalization (`TC1`, `TC5`, `TC7`).
 */

import { describe, expect, it } from "vitest";
import {
  BaseProgressParser,
  createProgressParser,
  FfmpegProgressParser,
  formatDuration,
  ImageMagickProgressParser,
  parseTimestampSeconds,
  YtDlpProgressParser
} from "../electron/progress-parser";

describe("CLI progress parser", () => {
  it("parses timestamps and formats durations", () => {
    expect(parseTimestampSeconds("01:02:03.50")).toBe(3723.5);
    expect(parseTimestampSeconds("invalid")).toBeNull();
    expect(formatDuration(83)).toBe("01:23");
    expect(formatDuration(3723)).toBe("1:02:03");
  });

  it("instantiates polymorphic BaseProgressParser subclasses per tool", () => {
    const yt = createProgressParser("yt-dlp");
    const ff = createProgressParser("ffmpeg");
    const im = createProgressParser("imagemagick");

    expect(yt).toBeInstanceOf(BaseProgressParser);
    expect(yt).toBeInstanceOf(YtDlpProgressParser);
    expect(ff).toBeInstanceOf(BaseProgressParser);
    expect(ff).toBeInstanceOf(FfmpegProgressParser);
    expect(im).toBeInstanceOf(BaseProgressParser);
    expect(im).toBeInstanceOf(ImageMagickProgressParser);
  });

  it("parses yt-dlp download progress, speed, ETA, and post-processing lines", () => {
    const parser = createProgressParser("yt-dlp");

    expect(parser.push("[youtube] abc123: Downloading webpage\n")).toEqual([
      {
        percent: null,
        stage: "Preparing",
        detail: "abc123: Downloading webpage",
        message: "[youtube] abc123: Downloading webpage"
      }
    ]);

    expect(parser.push("[download]  42.3% of   50.12MiB at    3.45MiB/s ETA 00:08\n")).toEqual([
      {
        percent: 42.3,
        stage: "Downloading",
        detail: "50.12MiB · 3.45MiB/s · ETA 00:08",
        message: "[download]  42.3% of   50.12MiB at    3.45MiB/s ETA 00:08"
      }
    ]);

    expect(parser.push("[Merger] Merging formats into \"clip.mp4\"\n")).toEqual([
      {
        percent: null,
        stage: "Post-processing",
        detail: "Merging formats into \"clip.mp4\"",
        message: "[Merger] Merging formats into \"clip.mp4\""
      }
    ]);
  });

  it("scales yt-dlp multi-video playlist progress across playlist items", () => {
    const parser = createProgressParser("yt-dlp");

    expect(parser.push("[download] Downloading item 2 of 4\n")).toEqual([
      {
        percent: 25,
        stage: "Item 2/4 · Preparing",
        detail: "Downloading item 2 of 4",
        message: "[download] Downloading item 2 of 4"
      }
    ]);

    expect(parser.push("[download]  50.0% of   20.00MiB at    2.00MiB/s ETA 00:05\n")).toEqual([
      {
        percent: 37.5,
        stage: "Item 2/4 · Downloading",
        detail: "20.00MiB · 2.00MiB/s · ETA 00:05",
        message: "[download]  50.0% of   20.00MiB at    2.00MiB/s ETA 00:05"
      }
    ]);
  });

  it("computes FFmpeg progress percentages from Duration and time= across chunks", () => {
    const parser = createProgressParser("ffmpeg");

    expect(parser.push("  Duration: 00:01:40.00, start: 0.000000, bitrate: 1500 kb/s\n")).toEqual([
      {
        percent: 0,
        stage: "Inspecting media",
        detail: "Duration 01:40",
        message: "Duration: 00:01:40.00, start: 0.000000, bitrate: 1500 kb/s"
      }
    ]);

    // Split a single FFmpeg status update across two chunks.
    expect(parser.push("frame=  600 fps=60 q=23.0 size= 1024KiB time=00:00:")).toEqual([]);
    expect(parser.push("25.00 bitrate= 335.5kbits/s speed=2.5x\r")).toEqual([
      {
        percent: 25,
        stage: "Encoding",
        detail: "00:25 / 01:40 · 2.5x · ETA 00:30 · 335.5kbits/s",
        message: "frame=  600 fps=60 q=23.0 size= 1024KiB time=00:00:25.00 bitrate= 335.5kbits/s speed=2.5x"
      }
    ]);
  });

  it("falls back to indeterminate FFmpeg progress when Duration is N/A", () => {
    const parser = createProgressParser("ffmpeg");
    expect(parser.push("  Duration: N/A, start: 0.000000\n")).toEqual([]);
    expect(parser.push("frame=10 fps=30 time=00:00:01.00 speed=1.0x\r")).toEqual([
      {
        percent: null,
        stage: "Encoding",
        detail: "00:01 · 1x",
        message: "frame=10 fps=30 time=00:00:01.00 speed=1.0x"
      }
    ]);
  });

  it("scales ImageMagick Load/Save monitor progress smoothly across 0-100%", () => {
    const parser = createProgressParser("imagemagick");

    expect(
      parser.push(
        "Load/Image//tmp[a.png]: 100 of 400, 25% complete\rLoad/Image//tmp[a.png]: 101 of 400, 25% complete\rSave/Image//tmp[a.jpg]: 200 of 400, 50% complete\r"
      )
    ).toEqual([
      {
        percent: 12.5,
        stage: "Loading image",
        detail: "13%",
        message: "Load/Image//tmp[a.png]: 100 of 400, 25% complete"
      },
      {
        percent: 75,
        stage: "Saving image",
        detail: "75%",
        message: "Save/Image//tmp[a.jpg]: 200 of 400, 50% complete"
      }
    ]);
  });
});
