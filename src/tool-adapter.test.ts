/**
 * @fileoverview Unit test suite for the `CliToolAdapter` inheritance hierarchy and Emergency Stop
 * subprocess-tree cancellation (`electron/tool-adapter.ts`).
 *
 * Verifies polymorphic `ToolId` -> `CliToolAdapter` dispatch, automatic `yt-dlp` remote EJS
 * YouTube challenge solver flag injection, concise diagnostic stderr formatting (`TC9`–`TC11`),
 * and live child-process termination (`cancelActive()`).
 */

import { describe, expect, it } from "vitest";
import {
  cancelAllActiveTools,
  CliToolAdapter,
  FfmpegAdapter,
  getToolAdapter,
  ImageMagickAdapter,
  YtDlpAdapter
} from "../electron/tool-adapter";
import {
  type BaseProgressParser,
  FfmpegProgressParser,
  ImageMagickProgressParser,
  YtDlpProgressParser
} from "../electron/progress-parser";
import type { ToolId } from "../electron/shared";

class NodeSleepTestAdapter extends CliToolAdapter {
  readonly toolId: ToolId = "ffmpeg";

  createProgressParser(): BaseProgressParser {
    return new FfmpegProgressParser();
  }

  protected override resolveVerifiedExecutable(): string {
    return process.execPath;
  }
}

describe("CLI tool adapters (OOD inheritance & Adapter pattern)", () => {
  it("resolves concrete CliToolAdapter subclasses polymorphically by ToolId", () => {
    const ytAdapter = getToolAdapter("yt-dlp");
    const ffmpegAdapter = getToolAdapter("ffmpeg");
    const magickAdapter = getToolAdapter("imagemagick");

    expect(ytAdapter).toBeInstanceOf(CliToolAdapter);
    expect(ytAdapter).toBeInstanceOf(YtDlpAdapter);
    expect(ytAdapter.createProgressParser()).toBeInstanceOf(YtDlpProgressParser);

    expect(ffmpegAdapter).toBeInstanceOf(CliToolAdapter);
    expect(ffmpegAdapter).toBeInstanceOf(FfmpegAdapter);
    expect(ffmpegAdapter.createProgressParser()).toBeInstanceOf(FfmpegProgressParser);

    expect(magickAdapter).toBeInstanceOf(CliToolAdapter);
    expect(magickAdapter).toBeInstanceOf(ImageMagickAdapter);
    expect(magickAdapter.createProgressParser()).toBeInstanceOf(ImageMagickProgressParser);
  });

  it("enables remote EJS YouTube challenge solver components without duplicating flags", () => {
    const ytAdapter = new YtDlpAdapter();
    expect(ytAdapter.withRemoteChallengeSolver(["--newline", "https://youtu.be/abc"])).toEqual([
      "--remote-components",
      "ejs:github",
      "--newline",
      "https://youtu.be/abc"
    ]);
    expect(ytAdapter.withRemoteChallengeSolver(["--remote-components", "ejs:npm", "https://youtu.be/abc"])).toEqual([
      "--remote-components",
      "ejs:npm",
      "https://youtu.be/abc"
    ]);
  });

  it("extracts diagnostic error summaries cleanly from noisy CLI stderr and hints on JSC failures", () => {
    const adapter = getToolAdapter("yt-dlp");
    const stderr = [
      "[generic] Extracting URL: https://invalid.example/video",
      "WARNING: Falling back on generic information extractor",
      "ERROR: [generic] Unsupported URL: https://invalid.example/video"
    ].join("\n");

    expect(adapter.formatDiagnosticError(stderr, 1)).toBe(
      "ERROR: [generic] Unsupported URL: https://invalid.example/video"
    );
    expect(
      adapter.formatDiagnosticError(
        "WARNING: [youtube] [jsc] Error solving 2 challenge requests using \"deno\" provider",
        1
      )
    ).toContain("click Update on yt-dlp");
    expect(adapter.formatDiagnosticError("", 2)).toBe("yt-dlp exited with code 2.");
  });

  it("terminates a running subprocess immediately via cancelActive() and reports cancelled=true", async () => {
    expect(cancelAllActiveTools()).toBe(false);

    const testAdapter = new NodeSleepTestAdapter();
    const execution = testAdapter.execute(["-e", "setTimeout(() => {}, 15000)"]);
    expect(testAdapter.activeJobCount).toBe(1);

    setTimeout(() => {
      expect(testAdapter.cancelActive()).toBe(true);
    }, 60);

    const result = await execution;
    expect(result.cancelled).toBe(true);
    expect(testAdapter.activeJobCount).toBe(0);
  });
});
