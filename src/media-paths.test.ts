/**
 * @fileoverview Unit test suite for cross-platform path manipulation helpers (`src/media-paths.ts`).
 * Verifies deterministic basename extraction, final-extension replacement, and Windows/POSIX
 * output directory joining across single and batch conversion workflows (`TC1`–`TC8`, `TC12`).
 */

import { describe, expect, it } from "vitest";
import { fileName, joinStoragePath, replaceExtension } from "./media-paths";

describe("media path helpers", () => {
  it("extracts file names from Windows and POSIX paths", () => {
    expect(fileName("C:\\media\\wallpaper.png")).toBe("wallpaper.png");
    expect(fileName("/media/wallpaper.png")).toBe("wallpaper.png");
  });

  it("replaces only the final extension and preserves the directory", () => {
    // Multi-dot filenames (`clip.source.mp4`) must retain intermediate dots.
    expect(replaceExtension("C:\\media\\clip.source.mp4", "mp3")).toBe("C:\\media\\clip.source.mp3");
    expect(replaceExtension("/media/wallpaper.png", "jpg")).toBe("/media/wallpaper.jpg");
  });

  it("uses a safe fallback for an empty path", () => {
    expect(fileName("")).toBe("output");
  });

  it("joins storage directory and file name cross-platform", () => {
    // Normalizes trailing slashes while respecting the host directory's path separator style.
    expect(joinStoragePath("C:\\media", "clip.mp4")).toBe("C:\\media\\clip.mp4");
    expect(joinStoragePath("C:\\media\\", "clip.mp4")).toBe("C:\\media\\clip.mp4");
    expect(joinStoragePath("/Users/alex/Downloads", "clip.mp4")).toBe("/Users/alex/Downloads/clip.mp4");
    expect(joinStoragePath("/Users/alex/Downloads/", "clip.mp4")).toBe("/Users/alex/Downloads/clip.mp4");
    expect(joinStoragePath("", "clip.mp4")).toBe("clip.mp4");
  });
});
