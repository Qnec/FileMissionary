/**
 * @fileoverview Unit test suite for CLI argument builders and codec compatibility matrices
 * (`src/conversion-args.ts`).
 *
 * UAT Traceability:
 * - Image conversion & lossy quality slider (`TC1`, `TC5`, `TC7`)
 * - Quick & advanced YouTube/video downloads, bitrate caps, and audio-only extraction (`TC2`, `TC6`, `TC14`)
 * - Batch playlist downloading via `--yes-playlist` (`TC13`)
 * - Offline video/audio transcoding, stream copy, hardware encoders, and audio extraction (`TC3`, `TC4`, `TC8`, `TC12`)
 */

import { describe, expect, it } from "vitest";
import {
  buildDownloadArgs,
  buildImageConvertArgs,
  buildVideoConvertArgs,
  clampSetting,
  formatBitrateLabel,
  getAvailableAudioCodecs,
  getAvailableVideoCodecs,
  getMatchingHardwareEncoders,
  hasPlaylistParam,
  isAudioOnlyFormat,
  isLosslessAudioCodec,
  isLossyImageFormat,
  isPurePlaylistUrl,
  parseStoredNumber,
  parseStoredOption,
  UNLIMITED_DOWNLOAD_BITRATE_KBPS,
  willStreamCopyAudio,
  willStreamCopyVideo
} from "./conversion-args";

describe("conversion argument builders", () => {
  it("clamps settings and safely parses stored numeric and union values", () => {
    expect(clampSetting(150, 1, 100)).toBe(100);
    expect(clampSetting(-10, 1, 100)).toBe(1);
    expect(clampSetting(Number.NaN, 64, 320)).toBe(64);
    expect(parseStoredNumber(null, 85, 1, 100)).toBe(85);
    expect(parseStoredNumber("invalid", 192, 64, 320)).toBe(192);
    expect(parseStoredNumber("256", 192, 64, 320)).toBe(256);
    expect(parseStoredNumber("500", 192, 64, 320)).toBe(320);
    expect(parseStoredOption("vp9", ["auto", "h264", "vp9"] as const, "auto")).toBe("vp9");
    expect(parseStoredOption("unknown", ["auto", "h264", "vp9"] as const, "auto")).toBe("auto");
  });

  it("applies -quality only to lossy image formats", () => {
    expect(isLossyImageFormat("jpg")).toBe(true);
    expect(isLossyImageFormat("jpeg")).toBe(true);
    expect(isLossyImageFormat("webp")).toBe(true);
    expect(isLossyImageFormat("png")).toBe(false);
    expect(isLossyImageFormat("tiff")).toBe(false);

    expect(buildImageConvertArgs("/in/photo.png", "/out/photo.jpg", "jpg", 82)).toEqual([
      "-monitor",
      "/in/photo.png",
      "-quality",
      "82",
      "/out/photo.jpg"
    ]);
    expect(buildImageConvertArgs("/in/photo.jpg", "/out/photo.png", "png", 50)).toEqual([
      "-monitor",
      "/in/photo.jpg",
      "/out/photo.png"
    ]);
  });

  it("uses stream copy at 100% auto quality or explicit copy codec", () => {
    expect(willStreamCopyVideo("mp4", "auto", 100, "auto")).toBe(true);
    expect(willStreamCopyVideo("mp4", "auto", 100, "h264")).toBe(false);
    expect(willStreamCopyVideo("mp4", "auto", 60, "copy")).toBe(true);
    expect(willStreamCopyVideo("mp4", "auto", 80, "auto")).toBe(false);
    expect(willStreamCopyVideo("mp4", "h264_videotoolbox", 100, "auto")).toBe(false);
    expect(willStreamCopyVideo("webm", "auto", 100, "auto")).toBe(false);
    expect(willStreamCopyAudio("mp4", "auto", 100, "auto", "opus")).toBe(false);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mov",
        output: "/out/clip.mp4",
        format: "mp4",
        videoCodec: "auto",
        audioCodec: "auto",
        hardwareEncoder: "auto",
        softwareEncoders: ["libx264"],
        videoQuality: 100,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/clip.mov", "-c", "copy", "/out/clip.mp4"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mov",
        output: "/out/clip.mp4",
        format: "mp4",
        videoCodec: "copy",
        audioCodec: "opus",
        hardwareEncoder: "auto",
        softwareEncoders: ["libopus"],
        videoQuality: 50,
        audioBitrate: 160
      })
    ).toEqual(["-y", "-i", "/in/clip.mov", "-c:v", "copy", "-c:a", "libopus", "-b:a", "160k", "/out/clip.mp4"]);
  });

  it("supports H.264, H.265, AV1, VP9, and audio codec selection in conversion", () => {
    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mov",
        output: "/out/clip.mp4",
        format: "mp4",
        videoCodec: "h265",
        audioCodec: "aac",
        hardwareEncoder: "hevc_videotoolbox",
        softwareEncoders: ["libx265"],
        videoQuality: 85,
        audioBitrate: 256
      })
    ).toEqual(["-y", "-i", "/in/clip.mov", "-c:v", "hevc_videotoolbox", "-q:v", "85", "-c:a", "aac", "-b:a", "256k", "/out/clip.mp4"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mov",
        output: "/out/clip.mkv",
        format: "mkv",
        videoCodec: "av1",
        audioCodec: "flac",
        hardwareEncoder: "auto",
        softwareEncoders: ["libsvtav1", "flac"],
        videoQuality: 75,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/clip.mov", "-c:v", "libsvtav1", "-crf", "27", "-c:a", "flac", "/out/clip.mkv"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mp4",
        output: "/out/clip.webm",
        format: "webm",
        videoCodec: "auto",
        audioCodec: "auto",
        hardwareEncoder: "auto",
        softwareEncoders: ["libvpx-vp9", "libopus"],
        videoQuality: 80,
        audioBitrate: 128
      })
    ).toEqual(["-y", "-i", "/in/clip.mp4", "-c:v", "libvpx-vp9", "-crf", "19", "-b:v", "0", "-c:a", "libopus", "-b:a", "128k", "/out/clip.webm"]);
  });

  it("filters available codecs and hardware encoders per container", () => {
    const hw = ["h264_videotoolbox", "hevc_videotoolbox"];
    const sw = ["libx264", "libx265", "libsvtav1", "libvpx-vp9", "mpeg4", "libopus", "libmp3lame", "flac", "aac"];

    expect(getAvailableVideoCodecs("mp4", hw, sw)).toEqual(["auto", "h264", "h265", "vp9", "av1", "mpeg4", "copy"]);
    expect(getAvailableVideoCodecs("webm", hw, sw)).toEqual(["auto", "vp9", "av1"]);
    expect(getMatchingHardwareEncoders("h265", "mp4", hw)).toEqual(["hevc_videotoolbox"]);
    expect(getMatchingHardwareEncoders("vp9", "mp4", hw)).toEqual([]);
    expect(getAvailableAudioCodecs("webm", sw)).toEqual(["auto", "opus", "copy"]);
    expect(getAvailableAudioCodecs("mkv", sw)).toEqual(["auto", "aac", "opus", "mp3", "flac", "copy"]);
    expect(isLosslessAudioCodec("flac")).toBe(true);
    expect(isLosslessAudioCodec("opus")).toBe(false);
  });

  it("builds yt-dlp download args for video codecs, audio codecs, and audio extraction", () => {
    expect(
      buildDownloadArgs({
        url: "https://example.com/watch?v=1",
        storage: "/downloads",
        format: "mp4",
        videoResolution: "1080",
        videoCodec: "av1",
        audioCodec: "opus",
        audioBitrate: 192,
        ffmpegPath: "/usr/bin/ffmpeg"
      })
    ).toEqual([
      "--no-playlist",
      "--newline",
      "-f",
      "bestvideo[height<=1080][vcodec^=av01]+bestaudio[acodec^=opus]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best",
      "--print",
      "after_move:filepath",
      "-P",
      "/downloads",
      "--ffmpeg-location",
      "/usr/bin/ffmpeg",
      "--merge-output-format",
      "mp4",
      "https://example.com/watch?v=1"
    ]);

    expect(
      buildDownloadArgs({
        url: "https://example.com/watch?v=1",
        storage: "/downloads",
        format: "mp3",
        videoResolution: "1080",
        audioFormat: "flac",
        audioBitrate: 256,
        ffmpegPath: "/usr/bin/ffmpeg"
      })
    ).toEqual([
      "--no-playlist",
      "--newline",
      "-f",
      "bestaudio/best",
      "--print",
      "after_move:filepath",
      "-P",
      "/downloads",
      "--ffmpeg-location",
      "/usr/bin/ffmpeg",
      "--extract-audio",
      "--audio-format",
      "flac",
      "https://example.com/watch?v=1"
    ]);
  });

  it("supports target video bitrate mode in conversion and bitrate caps in downloads", () => {
    expect(formatBitrateLabel(750)).toBe("750 kbps");
    expect(formatBitrateLabel(4000)).toBe("4,000 kbps (4 Mbps)");
    expect(formatBitrateLabel(2500)).toBe("2,500 kbps (2.5 Mbps)");

    expect(willStreamCopyVideo("mp4", "auto", 100, "auto", "bitrate")).toBe(false);
    expect(willStreamCopyVideo("mp4", "auto", 100, "copy", "bitrate")).toBe(true);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mov",
        output: "/out/clip.mp4",
        format: "mp4",
        videoCodec: "auto",
        audioCodec: "aac",
        hardwareEncoder: "auto",
        softwareEncoders: ["libx264"],
        videoRateMode: "bitrate",
        videoQuality: 100,
        videoBitrate: 4500,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/clip.mov", "-c:v", "libx264", "-b:v", "4500k", "-c:a", "aac", "-b:a", "192k", "/out/clip.mp4"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mp4",
        output: "/out/clip.webm",
        format: "webm",
        videoCodec: "vp9",
        audioCodec: "opus",
        hardwareEncoder: "auto",
        softwareEncoders: ["libvpx-vp9", "libopus"],
        videoRateMode: "bitrate",
        videoQuality: 80,
        videoBitrate: 3000,
        audioBitrate: 128
      })
    ).toEqual(["-y", "-i", "/in/clip.mp4", "-c:v", "libvpx-vp9", "-b:v", "3000k", "-c:a", "libopus", "-b:a", "128k", "/out/clip.webm"]);

    expect(
      buildDownloadArgs({
        url: "https://example.com/watch?v=1",
        storage: "/downloads",
        format: "mp4",
        videoResolution: "1080",
        videoCodec: "auto",
        audioCodec: "auto",
        maxVideoBitrate: 2500,
        audioBitrate: 192,
        ffmpegPath: "/usr/bin/ffmpeg"
      })
    ).toEqual([
      "--no-playlist",
      "--newline",
      "-f",
      "bestvideo[ext=mp4][vcodec^=avc1][height<=1080][tbr<=2500]+bestaudio[ext=m4a][acodec^=mp4a]/bestvideo[ext=mp4][vcodec^=avc1][height<=1080]+bestaudio[ext=m4a][acodec^=mp4a]/best[ext=mp4][vcodec^=avc1][acodec^=mp4a][height<=1080]/best",
      "--print",
      "after_move:filepath",
      "-P",
      "/downloads",
      "--ffmpeg-location",
      "/usr/bin/ffmpeg",
      "--merge-output-format",
      "mp4",
      "--recode-video",
      "mp4",
      "https://example.com/watch?v=1"
    ]);

    expect(
      buildDownloadArgs({
        url: "https://example.com/watch?v=1",
        storage: "/downloads",
        format: "mp4",
        videoResolution: "best",
        videoCodec: "h264",
        audioCodec: "aac",
        maxVideoBitrate: UNLIMITED_DOWNLOAD_BITRATE_KBPS,
        audioBitrate: 192,
        ffmpegPath: "/usr/bin/ffmpeg"
      })[3]
    ).toBe("bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo+bestaudio/best/best");
  });

  it("supports batch playlist downloads via explicit toggle or dedicated playlist URLs", () => {
    expect(hasPlaylistParam("https://www.youtube.com/watch?v=abc&list=PL123")).toBe(true);
    expect(isPurePlaylistUrl("https://www.youtube.com/watch?v=abc&list=PL123")).toBe(false);
    expect(isPurePlaylistUrl("https://www.youtube.com/playlist?list=PL123")).toBe(true);

    expect(
      buildDownloadArgs({
        url: "https://www.youtube.com/playlist?list=PL123",
        storage: "/downloads",
        format: "mp4",
        videoResolution: "1080",
        audioBitrate: 192,
        ffmpegPath: "/usr/bin/ffmpeg"
      })[0]
    ).toBe("--yes-playlist");

    expect(
      buildDownloadArgs({
        url: "https://www.youtube.com/watch?v=abc&list=PL123",
        storage: "/downloads",
        format: "mp4",
        videoResolution: "1080",
        audioBitrate: 192,
        ffmpegPath: "/usr/bin/ffmpeg",
        playlist: true
      })[0]
    ).toBe("--yes-playlist");
  });

  it("builds FFmpeg arguments for local audio file conversions and audio extraction (MP3, M4A, Opus, FLAC, WAV)", () => {
    expect(isAudioOnlyFormat("mp3")).toBe(true);
    expect(isAudioOnlyFormat("wav")).toBe(true);
    expect(isAudioOnlyFormat("mp4")).toBe(false);
    expect(getAvailableVideoCodecs("flac", [], ["libx264"])).toEqual([]);

    expect(
      buildVideoConvertArgs({
        input: "/in/song.wav",
        output: "/out/song.mp3",
        format: "mp3",
        hardwareEncoder: "auto",
        softwareEncoders: ["libmp3lame"],
        videoQuality: 100,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/song.wav", "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "/out/song.mp3"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/clip.mp4",
        output: "/out/clip.flac",
        format: "flac",
        hardwareEncoder: "auto",
        softwareEncoders: ["flac"],
        videoQuality: 100,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/clip.mp4", "-vn", "-c:a", "flac", "/out/clip.flac"]);

    expect(
      buildVideoConvertArgs({
        input: "/in/song.mp3",
        output: "/out/song.wav",
        format: "wav",
        hardwareEncoder: "auto",
        softwareEncoders: [],
        videoQuality: 100,
        audioBitrate: 192
      })
    ).toEqual(["-y", "-i", "/in/song.mp3", "-vn", "-c:a", "pcm_s16le", "/out/song.wav"]);
  });
});
