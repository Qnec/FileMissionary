export const LOSSY_IMAGE_FORMATS = new Set(["jpg", "webp"]);
export const IMAGE_FORMATS = ["png", "jpg", "webp", "tiff"] as const;
export const VIDEO_FORMATS = ["mp4", "mkv", "webm", "mov", "mp3"] as const;

export const MAX_VIDEO_BITRATE_KBPS = 20000;
export const UNLIMITED_DOWNLOAD_BITRATE_KBPS = 20500;

export type DownloadVideoCodec = "auto" | "h264" | "h265" | "vp9" | "av1";
export type DownloadAudioCodec = "auto" | "aac" | "opus";
export type DownloadAudioFormat = "mp3" | "m4a" | "opus" | "flac" | "wav";

export type ConvertVideoCodec = "auto" | "h264" | "h265" | "vp9" | "av1" | "mpeg4" | "copy";
export type ConvertAudioCodec = "auto" | "aac" | "opus" | "mp3" | "flac" | "copy";
export type VideoRateMode = "quality" | "bitrate";

export interface VideoConvertOptions {
  input: string;
  output: string;
  format: string;
  videoCodec?: ConvertVideoCodec;
  audioCodec?: ConvertAudioCodec;
  hardwareEncoder: string;
  softwareEncoders: string[];
  videoRateMode?: VideoRateMode;
  videoQuality: number;
  videoBitrate?: number;
  audioBitrate: number;
}

export interface DownloadArgsOptions {
  url: string;
  storage: string;
  format: "mp4" | "mp3";
  videoResolution: string;
  videoCodec?: DownloadVideoCodec;
  audioCodec?: DownloadAudioCodec;
  maxVideoBitrate?: number;
  audioFormat?: DownloadAudioFormat;
  audioBitrate: number;
  ffmpegPath?: string;
}

/** Clamps a numeric setting into [min, max], falling back to min if non-finite. */
export function clampSetting(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Parses a stored integer setting safely, returning fallback if missing or invalid. */
export function parseStoredNumber(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampSetting(parsed, min, max);
}

/** Parses a stored string union setting safely, falling back if missing or unknown. */
export function parseStoredOption<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  if (raw && (allowed as readonly string[]).includes(raw)) {
    return raw as T;
  }
  return fallback;
}

/** Formats a bitrate in kbps into a compact kbps/Mbps label. */
export function formatBitrateLabel(kbps: number): string {
  if (kbps >= 1000) {
    const mbps = (kbps / 1000).toFixed(kbps % 1000 === 0 ? 1 : 2).replace(/\.?0+$/, "");
    return `${kbps.toLocaleString("en-US")} kbps (${mbps} Mbps)`;
  }
  return `${kbps} kbps`;
}

/** Returns true when the image format uses lossy compression quality. */
export function isLossyImageFormat(format: string): boolean {
  return LOSSY_IMAGE_FORMATS.has(format.toLowerCase());
}

/** Returns true when the audio codec or format is lossless/uncompressed. */
export function isLosslessAudioCodec(codec: string): boolean {
  return codec === "flac" || codec === "wav";
}

/** Builds ImageMagick arguments for image conversion with progress monitoring and optional quality. */
export function buildImageConvertArgs(input: string, output: string, format: string, quality: number): string[] {
  if (!isLossyImageFormat(format)) {
    return ["-monitor", input, output];
  }
  return ["-monitor", input, "-quality", String(clampSetting(quality, 1, 100)), output];
}

function hasAny(available: string[], candidates: string[]): boolean {
  return candidates.some((candidate) => available.includes(candidate));
}

/** Lists video codecs supported by the selected container and installed FFmpeg encoders. */
export function getAvailableVideoCodecs(
  format: string,
  hardwareEncoders: string[],
  softwareEncoders: string[]
): ConvertVideoCodec[] {
  if (format === "mp3") return [];
  const all = [...hardwareEncoders, ...softwareEncoders];
  const codecs: ConvertVideoCodec[] = ["auto"];

  if (format === "webm") {
    if (all.length === 0 || hasAny(all, ["libvpx-vp9", "libvpx"])) codecs.push("vp9");
    if (hasAny(all, ["libsvtav1", "libaom-av1", "av1_nvenc", "av1_qsv", "av1_amf"])) codecs.push("av1");
    return codecs;
  }

  codecs.push("h264");
  if (hasAny(all, ["libx265", "hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox"])) {
    codecs.push("h265");
  }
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

/** Filters hardware encoders compatible with the selected container and video codec. */
export function getMatchingHardwareEncoders(
  videoCodec: ConvertVideoCodec,
  format: string,
  hardwareEncoders: string[]
): string[] {
  if (format === "webm" || format === "mp3" || videoCodec === "vp9" || videoCodec === "mpeg4" || videoCodec === "copy") {
    return [];
  }
  const prefix = videoCodec === "h265" ? "hevc_" : videoCodec === "av1" ? "av1_" : "h264_";
  return hardwareEncoders.filter((encoder) => encoder.startsWith(prefix));
}

/** Lists audio codecs supported by the selected container and installed FFmpeg encoders. */
export function getAvailableAudioCodecs(format: string, softwareEncoders: string[]): ConvertAudioCodec[] {
  if (format === "mp3") return ["mp3"];
  const codecs: ConvertAudioCodec[] = ["auto"];

  if (format === "webm") {
    if (softwareEncoders.length === 0 || softwareEncoders.includes("libopus")) codecs.push("opus");
    codecs.push("copy");
    return codecs;
  }

  codecs.push("aac");
  if (format !== "mov" && softwareEncoders.includes("libopus")) {
    codecs.push("opus");
  }
  if (softwareEncoders.includes("libmp3lame")) {
    codecs.push("mp3");
  }
  if (format !== "mov" && softwareEncoders.includes("flac")) {
    codecs.push("flac");
  }
  codecs.push("copy");
  return codecs;
}

/** Returns true when video stream copy is used instead of re-encoding the video track. */
export function willStreamCopyVideo(
  format: string,
  hardwareEncoder: string,
  videoQuality: number,
  videoCodec: ConvertVideoCodec = "auto",
  videoRateMode: VideoRateMode = "quality"
): boolean {
  if (format === "mp3" || format === "webm") return false;
  if (videoCodec === "copy") return true;
  if (videoCodec !== "auto" || videoRateMode === "bitrate") return false;
  return hardwareEncoder === "auto" && clampSetting(videoQuality, 1, 100) === 100;
}

/** Returns true when audio stream copy is used instead of re-encoding the audio track. */
export function willStreamCopyAudio(
  format: string,
  hardwareEncoder: string,
  videoQuality: number,
  videoCodec: ConvertVideoCodec = "auto",
  audioCodec: ConvertAudioCodec = "auto",
  videoRateMode: VideoRateMode = "quality"
): boolean {
  if (format === "mp3") return false;
  if (audioCodec === "copy") return true;
  if (audioCodec !== "auto") return false;
  return willStreamCopyVideo(format, hardwareEncoder, videoQuality, videoCodec, videoRateMode);
}

function mapLinear(quality: number, lowOutput: number, highOutput: number): number {
  const q = clampSetting(quality, 1, 100);
  return Math.round(lowOutput + ((q - 1) / 99) * (highOutput - lowOutput));
}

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
      return ["-c:v", encoder, "-crf", String(mapLinear(q, 56, 10)), "-b:v", "0"];
    case "libvpx":
      return ["-c:v", encoder, "-crf", String(mapLinear(q, 56, 10)), "-b:v", `${mapLinear(q, 350, 4000)}k`];
    case "libopenh264":
      return ["-c:v", encoder, "-b:v", `${mapLinear(q, 400, 8000)}k`];
    default:
      return ["-c:v", "mpeg4", "-q:v", String(mapLinear(q, 31, 2))];
  }
}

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

/** Builds FFmpeg arguments for video and audio conversion with codec, rate control, and bitrate settings. */
export function buildVideoConvertArgs(options: VideoConvertOptions): string[] {
  const audioKbps = clampSetting(options.audioBitrate, 64, 320);
  const videoCodec = options.videoCodec ?? "auto";
  const audioCodec = options.audioCodec ?? "auto";
  const videoRateMode = options.videoRateMode ?? "quality";
  const videoBitrate = options.videoBitrate ?? 4000;

  if (options.format === "mp3") {
    return ["-y", "-i", options.input, "-vn", "-c:a", "libmp3lame", "-b:a", `${audioKbps}k`, options.output];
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

const DOWNLOAD_VIDEO_CODEC_FILTERS: Record<DownloadVideoCodec, string> = {
  auto: "[vcodec^=avc1]",
  h264: "[vcodec^=avc1]",
  h265: "[vcodec~='^(hev1|hvc1)']",
  vp9: "[vcodec~='^(vp9|vp09)']",
  av1: "[vcodec^=av01]"
};

const DOWNLOAD_AUDIO_CODEC_FILTERS: Record<DownloadAudioCodec, string> = {
  auto: "",
  aac: "[acodec^=mp4a]",
  opus: "[acodec^=opus]"
};

/** Builds yt-dlp arguments for downloading video or audio with codec, bitrate, and quality preferences. */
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
    const heightFilter = options.videoResolution === "best" ? "" : `[height<=${options.videoResolution}]`;
    const baseVideo = `bestvideo[ext=mp4][vcodec^=avc1]${heightFilter}`;
    const baseAudio = "bestaudio[ext=m4a][acodec^=mp4a]";
    const combinedFallback = `best[ext=mp4][vcodec^=avc1][acodec^=mp4a]${heightFilter}/best`;
    formatSelector = bitrateFilter
      ? `${baseVideo}${bitrateFilter}+${baseAudio}/${baseVideo}+${baseAudio}/${combinedFallback}`
      : `${baseVideo}+${baseAudio}/${combinedFallback}`;
  } else {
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

  const args = ["--no-playlist", "--newline", "-f", formatSelector, "--print", "after_move:filepath", "-P", options.storage];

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
    // Only force recode when using default/H.264+AAC compatible mode so explicit VP9/AV1/H.265/Opus choices are preserved.
    if ((videoCodec === "auto" || videoCodec === "h264") && audioCodec !== "opus") {
      args.push("--recode-video", "mp4");
    }
  }

  args.push(options.url);
  return args;
}
