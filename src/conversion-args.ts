/**
 * @fileoverview Pure CLI argument builders, codec compatibility matrices, and persisted
 * preference validators for ImageMagick, FFmpeg, and `yt-dlp`.
 *
 * Architectural Role (Facade Pattern):
 * Translates high-level user preferences (e.g., `"85% quality"`, `"H.265"`, `"Playlist"`,
 * `"FLAC lossless"`) into deterministic, injection-safe argument arrays ready for
 * `child_process.spawn()`. Keeping this module pure and side-effect-free allows comprehensive
 * unit testing in Vitest without mocking Electron or spawning real media binaries.
 */

/** Image formats that accept a lossy compression `-quality` percentage (`1–100`). */
export const LOSSY_IMAGE_FORMATS = new Set(["jpg", "jpeg", "webp"]);

/** Target conversion formats that produce audio-only files (`-vn` in FFmpeg). */
export const AUDIO_ONLY_FORMATS = new Set(["mp3", "m4a", "opus", "flac", "wav"]);

/** Supported output formats exposed in the Converter -> Images workflow. */
export const IMAGE_FORMATS = ["png", "jpg", "webp", "tiff"] as const;

/** Supported output containers exposed in the Converter -> Video / audio workflow. */
export const VIDEO_FORMATS = ["mp4", "mkv", "webm", "mov", "mp3", "m4a", "opus", "flac", "wav"] as const;

/** Upper bound (in kbps) for explicit target/cap video bitrate sliders (`20 Mbps`). */
export const MAX_VIDEO_BITRATE_KBPS = 20000;

/** Sentinel slider value above `MAX_VIDEO_BITRATE_KBPS` representing uncapped download bitrate. */
export const UNLIMITED_DOWNLOAD_BITRATE_KBPS = 20500;

/** Video codec choices supported during `yt-dlp` MP4 downloads. */
export type DownloadVideoCodec = "auto" | "h264" | "h265" | "vp9" | "av1";

/** Audio stream codec preferences supported during `yt-dlp` MP4 downloads. */
export type DownloadAudioCodec = "auto" | "aac" | "opus";

/** Output container/codec formats supported during `yt-dlp` audio-only extraction (`TC14`). */
export type DownloadAudioFormat = "mp3" | "m4a" | "opus" | "flac" | "wav";

/** Video codec choices supported during local FFmpeg conversions (`TC4`, `TC12`). */
export type ConvertVideoCodec = "auto" | "h264" | "h265" | "vp9" | "av1" | "mpeg4" | "copy";

/** Audio track codec choices supported during local FFmpeg video conversions. */
export type ConvertAudioCodec = "auto" | "aac" | "opus" | "mp3" | "flac" | "copy";

/** Rate-control strategy for FFmpeg video encoding: perceptual quality (`CRF`/`CQ`) vs. target `kbps`. */
export type VideoRateMode = "quality" | "bitrate";

/** Configuration payload passed to `buildVideoConvertArgs()`. */
export interface VideoConvertOptions {
  /** Absolute path to the source media file on disk. */
  input: string;
  /** Absolute destination path inside the user's selected output folder. */
  output: string;
  /** Target container extension (e.g., `"mp4"`, `"webm"`, `"mp3"`, `"flac"`). */
  format: string;
  /** Desired video codec, or `"auto"` / `"copy"`. */
  videoCodec?: ConvertVideoCodec;
  /** Desired audio codec, or `"auto"` / `"copy"`. */
  audioCodec?: ConvertAudioCodec;
  /** Selected GPU encoder identifier (e.g., `"h264_nvenc"`, `"hevc_videotoolbox"`), or `"auto"` for CPU. */
  hardwareEncoder: string;
  /** Detected software encoders available in the user's FFmpeg build. */
  softwareEncoders: string[];
  /** Video rate-control mode (`"quality"` or `"bitrate"`). */
  videoRateMode?: VideoRateMode;
  /** Perceptual video quality slider value (`1–100`; `100` triggers stream copy in `"auto"` mode). */
  videoQuality: number;
  /** Target video bitrate in kbps (`500–20000`) when `videoRateMode === "bitrate"`. */
  videoBitrate?: number;
  /** Target lossy audio bitrate in kbps (`64–320`). */
  audioBitrate: number;
}

/** Configuration payload passed to `buildDownloadArgs()`. */
export interface DownloadArgsOptions {
  /** Source video or playlist URL to download. */
  url: string;
  /** Destination directory passed to `yt-dlp -P`. */
  storage: string;
  /** Top-level download mode: `"mp4"` (muxed video+audio) or `"mp3"` (audio-only extraction). */
  format: "mp4" | "mp3";
  /** Maximum vertical resolution (`"best"`, `"2160"`, `"1080"`, `"720"`). */
  videoResolution: string;
  /** Preferred video stream codec filter. */
  videoCodec?: DownloadVideoCodec;
  /** Preferred audio stream codec filter. */
  audioCodec?: DownloadAudioCodec;
  /** Optional maximum total stream bitrate cap (`tbr<=...`) in kbps. */
  maxVideoBitrate?: number;
  /** Target audio format when `format === "mp3"` (`"mp3"`, `"m4a"`, `"opus"`, `"flac"`, `"wav"`). */
  audioFormat?: DownloadAudioFormat;
  /** Target audio extraction bitrate (`64–320` kbps) for lossy audio formats. */
  audioBitrate: number;
  /** Resolved path to `ffmpeg`, required for merging separate DASH video/audio streams into MP4. */
  ffmpegPath?: string;
  /** When `true`, downloads all entries in a playlist (`--yes-playlist`) rather than a single video (`TC13`). */
  playlist?: boolean;
}

// ---------------------------------------------------------------------------
// Sanitization, Storage Parsing & Formatting Helpers
// ---------------------------------------------------------------------------

/** Clamps a numeric setting into `[min, max]` rounded to an integer, falling back to `min` if `NaN`/`Infinity`. */
export function clampSetting(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Safely parses a `localStorage` integer setting, returning `fallback` if missing or non-numeric. */
export function parseStoredNumber(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampSetting(parsed, min, max);
}

/** Safely validates a `localStorage` string against an allowed literal union, returning `fallback` if unknown. */
export function parseStoredOption<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  if (raw && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return fallback;
}

/** Formats a bitrate value in `kbps` into a human-friendly `kbps` / `Mbps` readout for slider labels. */
export function formatBitrateLabel(kbps: number): string {
  if (kbps >= 1000) {
    const mbps = (kbps / 1000).toFixed(kbps % 1000 === 0 ? 1 : 2).replace(/\.?0+$/, "");
    return `${kbps.toLocaleString("en-US")} kbps (${mbps} Mbps)`;
  }
  return `${kbps} kbps`;
}

/** Returns `true` when the target image format uses lossy `-quality` compression (`JPG`/`JPEG`/`WebP`). */
export function isLossyImageFormat(format: string): boolean {
  return LOSSY_IMAGE_FORMATS.has(format.toLowerCase());
}

/** Returns `true` when the target conversion format is an audio-only container (`MP3`, `M4A`, `Opus`, `FLAC`, `WAV`). */
export function isAudioOnlyFormat(format: string): boolean {
  return AUDIO_ONLY_FORMATS.has(format.toLowerCase());
}

/** Returns `true` when the audio codec or container is lossless/uncompressed (`FLAC` or `WAV`), disabling lossy bitrate sliders. */
export function isLosslessAudioCodec(codec: string): boolean {
  const normalized = codec.toLowerCase();
  return normalized === "flac" || normalized === "wav";
}

/** Returns `true` when `url` carries a query playlist identifier (`?list=...` or `&list=...`). */
export function hasPlaylistParam(url: string): boolean {
  return /[?&]list=[^&#\s]+/i.test(url.trim());
}

/**
 * Returns `true` when `url` points directly to a dedicated playlist page (e.g., `/playlist?list=...`)
 * rather than an individual watch URL that merely happens to include `&list=...` context.
 */
export function isPurePlaylistUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!hasPlaylistParam(trimmed)) return false;
  return /\/playlist\?/i.test(trimmed) || !/[?&]v=[^&#\s]+/i.test(trimmed);
}

// ---------------------------------------------------------------------------
// ImageMagick Argument Builder
// ---------------------------------------------------------------------------

/**
 * Builds `ImageMagick` (`magick`) CLI arguments with `-monitor` progress output and
 * conditional `-quality` compression for lossy target formats (`TC1`, `TC5`, `TC7`).
 */
export function buildImageConvertArgs(input: string, output: string, format: string, quality: number): string[] {
  if (!isLossyImageFormat(format)) {
    return ["-monitor", input, output];
  }
  return ["-monitor", input, "-quality", String(clampSetting(quality, 1, 100)), output];
}

// ---------------------------------------------------------------------------
// FFmpeg Codec Compatibility & Video/Audio Argument Builders
// ---------------------------------------------------------------------------

function hasAny(available: string[], candidates: string[]): boolean {
  return candidates.some((candidate) => available.includes(candidate));
}

/**
 * Computes the list of valid video codecs for `format` intersected with the encoders
 * actually compiled into the user's local FFmpeg installation.
 */
export function getAvailableVideoCodecs(
  format: string,
  hardwareEncoders: string[],
  softwareEncoders: string[]
): ConvertVideoCodec[] {
  if (isAudioOnlyFormat(format)) return [];
  const all = [...hardwareEncoders, ...softwareEncoders];
  const codecs: ConvertVideoCodec[] = ["auto"];

  // WebM strictly supports VP8/VP9 and AV1 video streams (no H.264/HEVC or arbitrary stream copy).
  if (format === "webm") {
    if (all.length === 0 || hasAny(all, ["libvpx-vp9", "libvpx"])) codecs.push("vp9");
    if (hasAny(all, ["libsvtav1", "libaom-av1", "av1_nvenc", "av1_qsv", "av1_amf"])) codecs.push("av1");
    return codecs;
  }

  codecs.push("h264");
  if (hasAny(all, ["libx265", "hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox"])) {
    codecs.push("h265");
  }
  // MOV (QuickTime) has poor compatibility with VP9/AV1; restrict those to MP4/MKV.
  if (format !== "mov" && hasAny(all, ["libvpx-vp9", "libvpx"])) {
    codecs.push("vp9");
  }
  if (format !== "mov" && hasAny(all, ["libsvtav1", "libaom-av1", "av1_nvenc", "av1_qsv", "av1_amf"])) {
    codecs.push("av1");
  }
  if (all.includes("mpeg4")) {
    codecs.push("mpeg4");
  }
  codecs.push("copy");
  return codecs;
}

/** Filters detected GPU hardware encoders (`*_nvenc`, `*_qsv`, `*_amf`, `*_videotoolbox`) matching `videoCodec` and `format`. */
export function getMatchingHardwareEncoders(
  videoCodec: ConvertVideoCodec,
  format: string,
  hardwareEncoders: string[]
): string[] {
  if (format === "webm" || isAudioOnlyFormat(format) || videoCodec === "vp9" || videoCodec === "mpeg4" || videoCodec === "copy") {
    return [];
  }
  const prefix = videoCodec === "h265" ? "hevc_" : videoCodec === "av1" ? "av1_" : "h264_";
  return hardwareEncoders.filter((encoder) => encoder.startsWith(prefix));
}

/** Computes valid audio track codecs for `format` based on detected FFmpeg software encoders. */
export function getAvailableAudioCodecs(format: string, softwareEncoders: string[]): ConvertAudioCodec[] {
  const lower = format.toLowerCase();
  if (lower === "mp3") return ["mp3"];
  if (lower === "m4a") return ["aac"];
  if (lower === "opus") return ["opus"];
  if (lower === "flac") return ["flac"];
  if (lower === "wav") return ["auto"];
  const codecs: ConvertAudioCodec[] = ["auto"];

  if (lower === "webm") {
    if (softwareEncoders.length === 0 || softwareEncoders.includes("libopus")) codecs.push("opus");
    codecs.push("copy");
    return codecs;
  }

  codecs.push("aac");
  if (lower !== "mov" && softwareEncoders.includes("libopus")) {
    codecs.push("opus");
  }
  if (softwareEncoders.includes("libmp3lame")) {
    codecs.push("mp3");
  }
  if (lower !== "mov" && softwareEncoders.includes("flac")) {
    codecs.push("flac");
  }
  codecs.push("copy");
  return codecs;
}

/**
 * Determines whether the video stream should be remuxed losslessly (`-c:v copy`) without re-encoding.
 * By design, `"auto"` codec at `100%` quality defaults to fast stream copy unless WebM, a GPU encoder,
 * or explicit target-bitrate mode was requested.
 */
export function willStreamCopyVideo(
  format: string,
  hardwareEncoder: string,
  videoQuality: number,
  videoCodec: ConvertVideoCodec = "auto",
  videoRateMode: VideoRateMode = "quality"
): boolean {
  if (isAudioOnlyFormat(format) || format === "webm") return false;
  if (videoCodec === "copy") return true;
  if (videoCodec !== "auto" || videoRateMode === "bitrate") return false;
  return hardwareEncoder === "auto" && clampSetting(videoQuality, 1, 100) === 100;
}

/** Determines whether the audio stream should be copied directly (`-c:a copy`) without re-encoding. */
export function willStreamCopyAudio(
  format: string,
  hardwareEncoder: string,
  videoQuality: number,
  videoCodec: ConvertVideoCodec = "auto",
  audioCodec: ConvertAudioCodec = "auto",
  videoRateMode: VideoRateMode = "quality"
): boolean {
  if (isAudioOnlyFormat(format)) return false;
  if (audioCodec === "copy") return true;
  if (audioCodec !== "auto") return false;
  return willStreamCopyVideo(format, hardwareEncoder, videoQuality, videoCodec, videoRateMode);
}

/** Linearly maps a UI quality percentage (`1–100`) onto an encoder's native quantizer/CRF scale (`lowOutput..highOutput`). */
function mapLinear(quality: number, lowOutput: number, highOutput: number): number {
  const q = clampSetting(quality, 1, 100);
  return Math.round(lowOutput + ((q - 1) / 99) * (highOutput - lowOutput));
}

/** Selects the concrete FFmpeg `-c:v` encoder name from the user's codec choice and detected encoders. */
function resolveVideoEncoder(
  format: string,
  videoCodec: ConvertVideoCodec,
  hardwareEncoder: string,
  softwareEncoders: string[]
): string {
  const targetCodec: ConvertVideoCodec = videoCodec === "auto"
    ? (format === "webm" ? "vp9" : "h264")
    : videoCodec;

  if (targetCodec === "vp9") {
    return softwareEncoders.includes("libvpx-vp9") ? "libvpx-vp9" : "libvpx";
  }
  if (targetCodec === "mpeg4") {
    return "mpeg4";
  }
  if (targetCodec === "h265") {
    if (hardwareEncoder.startsWith("hevc_")) return hardwareEncoder;
    return "libx265";
  }
  if (targetCodec === "av1") {
    if (hardwareEncoder.startsWith("av1_")) return hardwareEncoder;
    if (softwareEncoders.includes("libsvtav1")) return "libsvtav1";
    return "libaom-av1";
  }

  if (hardwareEncoder.startsWith("h264_")) return hardwareEncoder;
  if (softwareEncoders.includes("libx264")) return "libx264";
  if (softwareEncoders.includes("libopenh264")) return "libopenh264";
  return "mpeg4";
}

/**
 * Translates UI rate-control settings (`quality` % vs. `bitrate` kbps) into encoder-specific
 * FFmpeg flags (`-crf`, `-cq`, `-global_quality`, `-qp_i/-qp_p`, `-q:v`, or `-b:v`).
 * Note: For CRF/CQ quantizers, lower numbers mean higher visual fidelity (e.g., `100%` -> CRF `16`).
 */
function encoderRateFlags(
  encoder: string,
  videoRateMode: VideoRateMode,
  videoQuality: number,
  videoBitrate: number
): string[] {
  if (videoRateMode === "bitrate") {
    return ["-c:v", encoder, "-b:v", `${clampSetting(videoBitrate, 500, MAX_VIDEO_BITRATE_KBPS)}k`];
  }

  const q = clampSetting(videoQuality, 1, 100);
  const h264Quantizer = mapLinear(q, 45, 16);
  const av1Quantizer = mapLinear(q, 55, 18);

  if (encoder.endsWith("_nvenc")) {
    const cq = encoder.startsWith("av1_") ? mapLinear(q, 50, 18) : h264Quantizer;
    return ["-c:v", encoder, "-cq", String(cq)];
  }
  if (encoder.endsWith("_qsv")) {
    const gq = encoder.startsWith("av1_") ? mapLinear(q, 50, 18) : h264Quantizer;
    return ["-c:v", encoder, "-global_quality", String(gq)];
  }
  if (encoder.endsWith("_amf")) {
    const qp = encoder.startsWith("av1_") ? mapLinear(q, 50, 18) : h264Quantizer;
    return ["-c:v", encoder, "-rc", "cqp", "-qp_i", String(qp), "-qp_p", String(qp)];
  }
  if (encoder.endsWith("_videotoolbox")) {
    // Apple VideoToolbox uses `-q:v` on a direct 1..100 scale (100 = highest quality).
    return ["-c:v", encoder, "-q:v", String(q)];
  }

  switch (encoder) {
    case "libx264":
      return ["-c:v", encoder, "-crf", String(h264Quantizer)];
    case "libx265":
      return ["-c:v", encoder, "-crf", String(mapLinear(q, 45, 18))];
    case "libsvtav1":
      return ["-c:v", encoder, "-crf", String(av1Quantizer)];
    case "libaom-av1":
      return ["-c:v", encoder, "-crf", String(av1Quantizer), "-b:v", "0"];
    case "libvpx-vp9":
      // libvpx-vp9 requires `-b:v 0` alongside `-crf` to unlock constrained-quality mode.
      return ["-c:v", encoder, "-crf", String(mapLinear(q, 56, 10)), "-b:v", "0"];
    case "libvpx":
      return ["-c:v", encoder, "-crf", String(mapLinear(q, 56, 10)), "-b:v", `${mapLinear(q, 350, 4000)}k`];
    case "libopenh264":
      return ["-c:v", encoder, "-b:v", `${mapLinear(q, 400, 8000)}k`];
    default:
      return ["-c:v", "mpeg4", "-q:v", String(mapLinear(q, 31, 2))];
  }
}

/** Builds FFmpeg `-c:a` and `-b:a` flags for the audio track inside a video container. */
function resolveAudioFlags(
  format: string,
  audioCodec: ConvertAudioCodec,
  audioKbps: number,
  softwareEncoders: string[],
  copyAudio: boolean
): string[] {
  if (copyAudio) {
    return ["-c:a", "copy"];
  }
  const effectiveCodec: ConvertAudioCodec = audioCodec === "auto"
    ? (format === "webm" ? "opus" : "aac")
    : audioCodec;

  switch (effectiveCodec) {
    case "opus":
      return ["-c:a", softwareEncoders.includes("libopus") ? "libopus" : "libvorbis", "-b:a", `${audioKbps}k`];
    case "mp3":
      return ["-c:a", "libmp3lame", "-b:a", `${audioKbps}k`];
    case "flac":
      return ["-c:a", "flac"];
    default:
      return ["-c:a", "aac", "-b:a", `${audioKbps}k`];
  }
}

/**
 * Builds FFmpeg arguments for standalone audio conversions (`TC3`) and audio track extraction
 * from local videos (`TC8`), stripping any video stream via `-vn`.
 */
function buildAudioOnlyConvertArgs(
  input: string,
  output: string,
  format: string,
  audioKbps: number,
  softwareEncoders: string[]
): string[] {
  switch (format.toLowerCase()) {
    case "m4a":
      return ["-y", "-i", input, "-vn", "-c:a", "aac", "-b:a", `${audioKbps}k`, output];
    case "opus":
      return [
        "-y",
        "-i",
        input,
        "-vn",
        "-c:a",
        softwareEncoders.includes("libopus") ? "libopus" : "libvorbis",
        "-b:a",
        `${audioKbps}k`,
        output
      ];
    case "flac":
      return ["-y", "-i", input, "-vn", "-c:a", "flac", output];
    case "wav":
      return ["-y", "-i", input, "-vn", "-c:a", "pcm_s16le", output];
    default:
      return ["-y", "-i", input, "-vn", "-c:a", "libmp3lame", "-b:a", `${audioKbps}k`, output];
  }
}

/**
 * Builds complete FFmpeg CLI arguments for offline video/audio transcoding, stream copy,
 * or audio-only extraction (`TC3`, `TC4`, `TC8`, `TC12`).
 */
export function buildVideoConvertArgs(options: VideoConvertOptions): string[] {
  const audioKbps = clampSetting(options.audioBitrate, 64, 320);
  const videoCodec = options.videoCodec ?? "auto";
  const audioCodec = options.audioCodec ?? "auto";
  const videoRateMode = options.videoRateMode ?? "quality";
  const videoBitrate = options.videoBitrate ?? 4000;

  if (isAudioOnlyFormat(options.format)) {
    return buildAudioOnlyConvertArgs(options.input, options.output, options.format, audioKbps, options.softwareEncoders);
  }

  const copyVideo = willStreamCopyVideo(options.format, options.hardwareEncoder, options.videoQuality, videoCodec, videoRateMode);
  const copyAudio = willStreamCopyAudio(options.format, options.hardwareEncoder, options.videoQuality, videoCodec, audioCodec, videoRateMode);

  if (copyVideo && copyAudio) {
    return ["-y", "-i", options.input, "-c", "copy", options.output];
  }

  const videoFlags = copyVideo
    ? ["-c:v", "copy"]
    : encoderRateFlags(
        resolveVideoEncoder(options.format, videoCodec, options.hardwareEncoder, options.softwareEncoders),
        videoRateMode,
        options.videoQuality,
        videoBitrate
      );
  const audioFlags = resolveAudioFlags(options.format, audioCodec, audioKbps, options.softwareEncoders, copyAudio);

  return ["-y", "-i", options.input, ...videoFlags, ...audioFlags, options.output];
}

// ---------------------------------------------------------------------------
// yt-dlp Download Argument Builder
// ---------------------------------------------------------------------------

/** `yt-dlp` format-selector predicates matching specific video bitstream fourccs. */
const DOWNLOAD_VIDEO_CODEC_FILTERS: Record<DownloadVideoCodec, string> = {
  auto: "[vcodec^=avc1]",
  h264: "[vcodec^=avc1]",
  h265: "[vcodec~='^(hev1|hvc1)']",
  vp9: "[vcodec~='^(vp9|vp09)']",
  av1: "[vcodec^=av01]"
};

/** `yt-dlp` format-selector predicates matching specific audio stream codecs. */
const DOWNLOAD_AUDIO_CODEC_FILTERS: Record<DownloadAudioCodec, string> = {
  auto: "",
  aac: "[acodec^=mp4a]",
  opus: "[acodec^=opus]"
};

/**
 * Builds `yt-dlp` CLI arguments for quick MP4 downloads (`TC2`), advanced codec/bitrate
 * downloads (`TC6`), batch playlist downloads (`TC13`), and audio-only extraction (`TC14`).
 *
 * @throws {Error} When MP4 muxing is requested without an installed `ffmpegPath`.
 */
export function buildDownloadArgs(options: DownloadArgsOptions): string[] {
  const videoCodec = options.videoCodec ?? "auto";
  const audioCodec = options.audioCodec ?? "auto";
  const audioFormat = options.audioFormat ?? "mp3";
  const hasBitrateCap = typeof options.maxVideoBitrate === "number" && options.maxVideoBitrate < UNLIMITED_DOWNLOAD_BITRATE_KBPS;
  const bitrateFilter = hasBitrateCap ? `[tbr<=${clampSetting(options.maxVideoBitrate!, 500, MAX_VIDEO_BITRATE_KBPS)}]` : "";

  let formatSelector: string;
  if (options.format === "mp3") {
    formatSelector = "bestaudio/best";
  } else if (videoCodec === "auto" && audioCodec === "auto") {
    // Default compatibility profile: prefer H.264 (avc1) + AAC (mp4a) so MP4 outputs play natively everywhere.
    const heightFilter = options.videoResolution === "best" ? "" : `[height<=${options.videoResolution}]`;
    const baseVideo = `bestvideo[ext=mp4][vcodec^=avc1]${heightFilter}`;
    const baseAudio = "bestaudio[ext=m4a][acodec^=mp4a]";
    const combinedFallback = `best[ext=mp4][vcodec^=avc1][acodec^=mp4a]${heightFilter}/best`;
    formatSelector = bitrateFilter
      ? `${baseVideo}${bitrateFilter}+${baseAudio}/${baseVideo}+${baseAudio}/${combinedFallback}`
      : `${baseVideo}+${baseAudio}/${combinedFallback}`;
  } else {
    // Advanced codec profile: construct tiered fallback selectors preserving the user's explicit codec/height constraints.
    const heightFilter = options.videoResolution === "best" ? "" : `[height<=${options.videoResolution}]`;
    const videoFilter = videoCodec === "auto" ? "" : DOWNLOAD_VIDEO_CODEC_FILTERS[videoCodec];
    const audioFilter = DOWNLOAD_AUDIO_CODEC_FILTERS[audioCodec];
    const primary = `bestvideo${heightFilter}${videoFilter}${bitrateFilter}+bestaudio${audioFilter}`;
    const uncappedCodec = `bestvideo${heightFilter}${videoFilter}+bestaudio${audioFilter}`;
    const fallback = `bestvideo${heightFilter}+bestaudio/best${heightFilter}/best`;
    formatSelector = bitrateFilter
      ? `${primary}/${uncappedCodec}/${fallback}`
      : `${uncappedCodec}/${fallback}`;
  }

  // Enable full playlist downloading when explicitly toggled or when a dedicated `/playlist?list=` link is supplied.
  const playlistFlag = options.playlist || isPurePlaylistUrl(options.url) ? "--yes-playlist" : "--no-playlist";
  const args = [playlistFlag, "--newline", "-f", formatSelector, "--print", "after_move:filepath", "-P", options.storage];

  if (options.format === "mp3") {
    if (options.ffmpegPath) {
      args.push("--ffmpeg-location", options.ffmpegPath);
    }
    args.push("--extract-audio", "--audio-format", audioFormat);
    if (!isLosslessAudioCodec(audioFormat)) {
      const audioKbps = clampSetting(options.audioBitrate, 64, 320);
      args.push("--audio-quality", `${audioKbps}K`);
    }
  } else {
    if (!options.ffmpegPath) {
      throw new Error("FFmpeg is required to create an MP4.");
    }
    args.push("--ffmpeg-location", options.ffmpegPath, "--merge-output-format", "mp4");
    // Only force MP4 recoding in default/H.264+AAC mode so explicit VP9/AV1/H.265/Opus stream selections are preserved.
    if ((videoCodec === "auto" || videoCodec === "h264") && audioCodec !== "opus") {
      args.push("--recode-video", "mp4");
    }
  }

  args.push(options.url);
  return args;
}
