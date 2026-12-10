/**
 * @fileoverview React renderer root for FileMissionary v1.0.0.
 *
 * UI & Architectural Structure:
 * - **Downloader View:** Quick single-click MP4/Audio downloads (`yt-dlp`), playlist handling,
 *   URL metadata preview, and collapsible advanced codec/resolution/bitrate settings (Facade Pattern).
 * - **Converter View:** Offline single and sequential batch media conversions (`FFmpeg` for
 *   video/audio containers and audio extraction; `ImageMagick` for PNG/JPG/WebP/TIFF/HEIC images),
 *   with strict container-format state resets across tab switches.
 * - **Workflow Footer Panels:** Bottom-anchored Output Directory selector (with automatic
 *   folder prompt when unselected), live IPC progress bar with Emergency Stop (`■ Stop`),
 *   collapsible local Toolchain manager, and collapsible About / Open-Source Licenses attribution panel.
 */

import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ToolId, ToolProgress, ToolStatus } from "../electron/shared";
import {
  buildDownloadArgs,
  buildImageConvertArgs,
  buildVideoConvertArgs,
  type ConvertAudioCodec,
  type ConvertVideoCodec,
  type DownloadAudioCodec,
  type DownloadAudioFormat,
  type DownloadVideoCodec,
  formatBitrateLabel,
  getAvailableAudioCodecs,
  getAvailableVideoCodecs,
  getMatchingHardwareEncoders,
  hasPlaylistParam,
  IMAGE_FORMATS,
  isAudioOnlyFormat,
  isLosslessAudioCodec,
  isLossyImageFormat,
  isPurePlaylistUrl,
  MAX_VIDEO_BITRATE_KBPS,
  parseStoredNumber,
  parseStoredOption,
  UNLIMITED_DOWNLOAD_BITRATE_KBPS,
  VIDEO_FORMATS,
  type VideoRateMode,
  willStreamCopyAudio,
  willStreamCopyVideo
} from "./conversion-args";
import { fileName, joinStoragePath, replaceExtension } from "./media-paths";
import "./style.css";

/** Top-level workbench tabs. */
type View = "download" | "convert";

/** Primary download mode (`"mp4"` muxed video+audio vs. `"mp3"` audio-only extraction family). */
type DownloadFormat = "mp4" | "mp3";

/** Sub-mode inside the local Converter tab (`"video"` = FFmpeg video/audio; `"image"` = ImageMagick). */
type ConversionKind = "video" | "image";

// Allowed option arrays used to validate persisted localStorage preferences safely on startup.
const DOWNLOAD_VIDEO_CODECS: readonly DownloadVideoCodec[] = ["auto", "h264", "h265", "vp9", "av1"];
const DOWNLOAD_AUDIO_CODECS: readonly DownloadAudioCodec[] = ["auto", "aac", "opus"];
const DOWNLOAD_AUDIO_FORMATS: readonly DownloadAudioFormat[] = ["mp3", "m4a", "opus", "flac", "wav"];
const CONVERT_VIDEO_CODECS: readonly ConvertVideoCodec[] = ["auto", "h264", "h265", "vp9", "av1", "mpeg4", "copy"];
const CONVERT_AUDIO_CODECS: readonly ConvertAudioCodec[] = ["auto", "aac", "opus", "mp3", "flac", "copy"];
const VIDEO_RATE_MODES: readonly VideoRateMode[] = ["quality", "bitrate"];

const VIDEO_CODEC_LABELS: Record<ConvertVideoCodec, string> = {
  auto: "Automatic (copy at 100%)",
  h264: "H.264 (AVC)",
  h265: "H.265 (HEVC)",
  vp9: "VP9",
  av1: "AV1",
  mpeg4: "MPEG-4",
  copy: "Stream copy (no re-encode)"
};

const AUDIO_CODEC_LABELS: Record<ConvertAudioCodec, string> = {
  auto: "Automatic",
  aac: "AAC",
  opus: "Opus",
  mp3: "MP3",
  flac: "FLAC (lossless)",
  copy: "Copy original audio"
};

const FORMAT_OPTION_LABELS: Record<string, string> = {
  png: "PNG (lossless)",
  jpg: "JPG / JPEG",
  webp: "WebP",
  tiff: "TIFF",
  mp4: "MP4 (video)",
  mkv: "MKV (video)",
  webm: "WebM (video)",
  mov: "MOV (video)",
  mp3: "MP3 (audio)",
  m4a: "M4A / AAC (audio)",
  opus: "Opus (audio)",
  flac: "FLAC (lossless audio)",
  wav: "WAV (uncompressed audio)"
};

const AUDIO_ONLY_CODEC_LABELS: Record<string, string> = {
  mp3: "MP3 (libmp3lame)",
  m4a: "AAC (M4A)",
  opus: "Opus (libopus)",
  flac: "FLAC (lossless)",
  wav: "PCM 16-bit (WAV)"
};

/** Attribution metadata rendered inside the collapsible About & Open-Source Licenses panel. */
interface ThirdPartyNotice {
  name: string;
  license: string;
  url: string;
  role: string;
}

const THIRD_PARTY_NOTICES: readonly ThirdPartyNotice[] = [
  {
    name: "Electron",
    license: "MIT License",
    url: "https://www.electronjs.org/",
    role: "Cross-platform desktop runtime and context-isolated IPC shell."
  },
  {
    name: "React",
    license: "MIT License",
    url: "https://react.dev/",
    role: "Renderer user interface library."
  },
  {
    name: "yt-dlp",
    license: "Unlicense",
    url: "https://github.com/yt-dlp/yt-dlp",
    role: "Local command-line video, audio, and playlist downloader."
  },
  {
    name: "FFmpeg (LGPL profile)",
    license: "LGPL-2.1-or-later (build-dependent)",
    url: "https://ffmpeg.org/",
    role: "Local video/audio transcoding, stream muxing, and audio extraction."
  },
  {
    name: "ImageMagick",
    license: "ImageMagick License",
    url: "https://imagemagick.org/",
    role: "Local single and batch image format conversion (including HEIC)."
  }
];

/** Props for the reusable range slider control used across bitrate and quality settings. */
interface QualitySliderProps {
  label: string;
  valueLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  minLabel: string;
  maxLabel: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** Accessible labeled range slider displaying current value and min/max scale endpoints. */
function QualitySlider({
  label,
  valueLabel,
  value,
  min,
  max,
  step = 1,
  minLabel,
  maxLabel,
  disabled = false,
  onChange
}: QualitySliderProps) {
  return (
    <label className={`slider-field${disabled ? " is-disabled" : ""}`}>
      <span className="slider-header">
        <span>{label}</span>
        <span className="slider-value">{valueLabel}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="slider-scale">
        <span>{minLabel}</span>
        <span>{maxLabel}</span>
      </span>
    </label>
  );
}

function App() {
  const [view, setView] = useState<View>("download");
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [storage, setStorage] = useState("");
  const [message, setMessage] = useState("Ready");
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>(() =>
    parseStoredOption(localStorage.getItem("download-format"), ["mp4", "mp3"] as const, "mp4")
  );
  const [downloadPlaylist, setDownloadPlaylist] = useState(() => localStorage.getItem("download-playlist") === "true");
  const [quality, setQuality] = useState(() => localStorage.getItem("download-quality") || "best");
  const [downloadVideoCodec, setDownloadVideoCodec] = useState<DownloadVideoCodec>(() =>
    parseStoredOption(localStorage.getItem("download-video-codec"), DOWNLOAD_VIDEO_CODECS, "auto")
  );
  const [downloadAudioCodec, setDownloadAudioCodec] = useState<DownloadAudioCodec>(() =>
    parseStoredOption(localStorage.getItem("download-audio-codec"), DOWNLOAD_AUDIO_CODECS, "auto")
  );
  const [downloadMaxBitrate, setDownloadMaxBitrate] = useState(() =>
    parseStoredNumber(localStorage.getItem("download-max-video-bitrate"), UNLIMITED_DOWNLOAD_BITRATE_KBPS, 500, UNLIMITED_DOWNLOAD_BITRATE_KBPS)
  );
  const [downloadAudioFormat, setDownloadAudioFormat] = useState<DownloadAudioFormat>(() =>
    parseStoredOption(localStorage.getItem("download-audio-format"), DOWNLOAD_AUDIO_FORMATS, "mp3")
  );
  const [downloadAudioBitrate, setDownloadAudioBitrate] = useState(() =>
    parseStoredNumber(localStorage.getItem("download-audio-bitrate"), 192, 64, 320)
  );
  const [metadata, setMetadata] = useState<{ title?: string; duration?: number; thumbnail?: string; playlistCount?: number }>();
  const [inputs, setInputs] = useState<string[]>([]);
  const [conversionKind, setConversionKind] = useState<ConversionKind>("video");
  const [conversionFormat, setConversionFormat] = useState("mp4");
  const [videoCodec, setVideoCodec] = useState<ConvertVideoCodec>(() =>
    parseStoredOption(localStorage.getItem("convert-video-codec"), CONVERT_VIDEO_CODECS, "auto")
  );
  const [audioCodec, setAudioCodec] = useState<ConvertAudioCodec>(() =>
    parseStoredOption(localStorage.getItem("convert-audio-codec"), CONVERT_AUDIO_CODECS, "auto")
  );
  const [hardwareEncoder, setHardwareEncoder] = useState("auto");
  const [hardwareEncoders, setHardwareEncoders] = useState<string[]>([]);
  const [softwareEncoders, setSoftwareEncoders] = useState<string[]>([]);
  const [videoRateMode, setVideoRateMode] = useState<VideoRateMode>(() =>
    parseStoredOption(localStorage.getItem("convert-video-rate-mode"), VIDEO_RATE_MODES, "quality")
  );
  const [videoQuality, setVideoQuality] = useState(() =>
    parseStoredNumber(localStorage.getItem("convert-video-quality"), 100, 1, 100)
  );
  const [videoBitrate, setVideoBitrate] = useState(() =>
    parseStoredNumber(localStorage.getItem("convert-video-bitrate"), 4000, 500, MAX_VIDEO_BITRATE_KBPS)
  );
  const [audioBitrate, setAudioBitrate] = useState(() =>
    parseStoredNumber(localStorage.getItem("convert-audio-bitrate"), 192, 64, 320)
  );
  const [imageQuality, setImageQuality] = useState(() =>
    parseStoredNumber(localStorage.getItem("convert-image-quality"), 85, 1, 100)
  );
  const [progressState, setProgressState] = useState<{
    percent: number | null;
    stage: string;
    detail: string;
    message: string;
  } | null>(null);
  const batchRef = useRef<{ index: number; total: number }>({ index: 0, total: 1 });
  const cancelRequestedRef = useRef(false);
  const [lastOutput, setLastOutput] = useState("");
  const [showDownloadSettings, setShowDownloadSettings] = useState(() => localStorage.getItem("show-download-settings") === "true");
  const [showToolchain, setShowToolchain] = useState(() => localStorage.getItem("show-toolchain") === "true");
  const [showAbout, setShowAbout] = useState(() => localStorage.getItem("show-about") === "true");
  const [busy, setBusy] = useState(false);
  const [cancellableJob, setCancellableJob] = useState(false);
  const [stopping, setStopping] = useState(false);

  /** Refreshes backend CLI tool readiness and probes installed FFmpeg GPU/CPU encoders. */
  const refresh = async () => {
    const nextTools = await window.missionary.listTools();
    setTools(nextTools);
    if (nextTools.some((tool) => tool.id === "ffmpeg" && tool.installed)) {
      const [hardware, software] = await Promise.all([
        window.missionary.getHardwareEncoders(),
        window.missionary.getSoftwareEncoders()
      ]);
      setHardwareEncoders(hardware);
      setSoftwareEncoders(software);
    }
  };
  useEffect(() => { void refresh(); }, []);

  // Subscribe once to main-process `tools:progress` IPC updates and scale percentages across multi-file batches.
  useEffect(() => window.missionary.onProgress((update: ToolProgress) => {
    if (cancelRequestedRef.current) return;
    const { index, total } = batchRef.current;
    const scaledPercent = total > 1
      ? (update.percent !== null ? ((index + update.percent / 100) / total) * 100 : null)
      : update.percent;
    const stageBase = update.stage || "Working";
    const stage = total > 1 ? `File ${index + 1}/${total} · ${stageBase}` : stageBase;
    setProgressState({
      percent: scaledPercent,
      stage,
      detail: update.detail ?? "",
      message: update.message
    });
  }), []);
  useEffect(() => {
    localStorage.setItem("download-format", downloadFormat);
    localStorage.setItem("download-playlist", String(downloadPlaylist));
    localStorage.setItem("download-quality", quality);
    localStorage.setItem("download-video-codec", downloadVideoCodec);
    localStorage.setItem("download-audio-codec", downloadAudioCodec);
    localStorage.setItem("download-max-video-bitrate", String(downloadMaxBitrate));
    localStorage.setItem("download-audio-format", downloadAudioFormat);
    localStorage.setItem("download-audio-bitrate", String(downloadAudioBitrate));
  }, [downloadFormat, downloadPlaylist, quality, downloadVideoCodec, downloadAudioCodec, downloadMaxBitrate, downloadAudioFormat, downloadAudioBitrate]);
  useEffect(() => {
    localStorage.setItem("convert-video-codec", videoCodec);
    localStorage.setItem("convert-audio-codec", audioCodec);
    localStorage.setItem("convert-video-rate-mode", videoRateMode);
    localStorage.setItem("convert-video-quality", String(videoQuality));
    localStorage.setItem("convert-video-bitrate", String(videoBitrate));
    localStorage.setItem("convert-audio-bitrate", String(audioBitrate));
    localStorage.setItem("convert-image-quality", String(imageQuality));
  }, [videoCodec, audioCodec, videoRateMode, videoQuality, videoBitrate, audioBitrate, imageQuality]);
  useEffect(() => {
    localStorage.setItem("show-download-settings", String(showDownloadSettings));
  }, [showDownloadSettings]);
  useEffect(() => {
    localStorage.setItem("show-toolchain", String(showToolchain));
  }, [showToolchain]);
  useEffect(() => {
    localStorage.setItem("show-about", String(showAbout));
  }, [showAbout]);

  const availableVideoCodecs = useMemo(
    () => getAvailableVideoCodecs(conversionFormat, hardwareEncoders, softwareEncoders),
    [conversionFormat, hardwareEncoders, softwareEncoders]
  );
  const availableAudioCodecs = useMemo(
    () => getAvailableAudioCodecs(conversionFormat, softwareEncoders),
    [conversionFormat, softwareEncoders]
  );
  const effectiveVideoCodec = availableVideoCodecs.includes(videoCodec) ? videoCodec : "auto";
  const effectiveAudioCodec = availableAudioCodecs.includes(audioCodec) ? audioCodec : "auto";
  const matchingHardwareEncoders = useMemo(
    () => getMatchingHardwareEncoders(effectiveVideoCodec, conversionFormat, hardwareEncoders),
    [effectiveVideoCodec, conversionFormat, hardwareEncoders]
  );
  const effectiveHardwareEncoder = matchingHardwareEncoders.includes(hardwareEncoder) ? hardwareEncoder : "auto";

  const toolReady = (id: ToolId) => tools.some((tool) => tool.id === id && tool.installed);
  const purePlaylistLink = useMemo(() => isPurePlaylistUrl(url), [url]);
  const urlHasPlaylist = useMemo(() => hasPlaylistParam(url), [url]);
  const effectivePlaylist = downloadPlaylist || purePlaylistLink;
  const durationLabel = useMemo(() => {
    if (metadata?.playlistCount) {
      return `Playlist · ${metadata.playlistCount} item${metadata.playlistCount === 1 ? "" : "s"}`;
    }
    return metadata?.duration ? `${Math.floor(metadata.duration / 60)}:${String(metadata.duration % 60).padStart(2, "0")}` : "";
  }, [metadata]);
  const audioOnlyConversion = isAudioOnlyFormat(conversionFormat);
  const losslessAudioOnlyConversion = isLosslessAudioCodec(conversionFormat);
  const streamCopyVideo = conversionKind === "video" && willStreamCopyVideo(conversionFormat, effectiveHardwareEncoder, videoQuality, effectiveVideoCodec, videoRateMode);
  const streamCopyAudio = conversionKind === "video" && willStreamCopyAudio(conversionFormat, effectiveHardwareEncoder, videoQuality, effectiveVideoCodec, effectiveAudioCodec, videoRateMode);
  const losslessConvertAudio = isLosslessAudioCodec(effectiveAudioCodec);
  const losslessDownloadAudio = isLosslessAudioCodec(downloadAudioFormat);
  const lossyImage = isLossyImageFormat(conversionFormat);
  const downloadSummary = useMemo(() => {
    const scope = effectivePlaylist ? "Playlist" : "Single";
    if (downloadFormat === "mp4") {
      const parts = [
        "MP4",
        quality === "best" ? "Best" : `${quality}p`,
        downloadVideoCodec === "auto" ? "Auto codec" : downloadVideoCodec.toUpperCase(),
        scope
      ];
      if (downloadMaxBitrate < UNLIMITED_DOWNLOAD_BITRATE_KBPS) {
        parts.push(`≤ ${formatBitrateLabel(downloadMaxBitrate)}`);
      }
      return parts.join(" · ");
    }
    return `${downloadAudioFormat.toUpperCase()} · ${losslessDownloadAudio ? "Lossless" : `${downloadAudioBitrate} kbps`} · ${scope}`;
  }, [downloadFormat, quality, downloadVideoCodec, downloadMaxBitrate, downloadAudioFormat, losslessDownloadAudio, downloadAudioBitrate, effectivePlaylist]);

  /** Switches between Downloader and Converter tabs while clearing stale error banners. */
  function switchView(nextView: View) {
    setView(nextView);
    setError("");
  }

  /**
   * Switches Converter sub-tabs (`video` <-> `image`) and enforces container format resets
   * so video containers (e.g., `mp4`) can never leak into ImageMagick jobs or vice versa.
   */
  function switchConversionKind(kind: ConversionKind) {
    setConversionKind(kind);
    setError("");
    if (kind === "image" && !(IMAGE_FORMATS as readonly string[]).includes(conversionFormat)) {
      setConversionFormat("png");
    } else if (kind === "video" && !(VIDEO_FORMATS as readonly string[]).includes(conversionFormat)) {
      setConversionFormat("mp4");
    }
  }

  /** Triggers local installation of a missing backend CLI binary via IPC. */
  async function install(id: ToolId) {
    setBusy(true); setError(""); setMessage(`Installing ${id}...`);
    try { await window.missionary.installTool(id); await refresh(); setMessage(`${id} is ready.`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Installation failed."); setMessage("Installation failed."); }
    finally { setBusy(false); }
  }

  /** Downloads the latest upstream release of a locally managed tool (e.g., refreshing yt-dlp). */
  async function update(id: ToolId) {
    setBusy(true); setError(""); setMessage(`Updating ${id}...`);
    try { await window.missionary.updateTool(id); await refresh(); setMessage(`${id} updated to latest release.`); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Update failed."); setMessage("Update failed."); }
    finally { setBusy(false); }
  }

  /**
   * Emergency Stop: flags the active renderer loop as cancelled and instructs the main
   * process to terminate the active CLI subprocess tree immediately.
   */
  async function emergencyStop() {
    if (!cancellableJob || stopping) return;
    cancelRequestedRef.current = true;
    setStopping(true);
    setMessage("Stopping...");
    try {
      await window.missionary.cancelTool();
    } catch {
      // Active process already exited.
    }
  }

  /** Fetches non-downloading JSON metadata (title, thumbnail, duration, or playlist item count) via yt-dlp. */
  async function inspectUrl() {
    if (!url.trim()) return;
    if (!toolReady("yt-dlp")) { setError("Install yt-dlp before inspecting a link."); return; }
    cancelRequestedRef.current = false;
    setBusy(true); setCancellableJob(true); setStopping(false); setError("");
    setMessage(effectivePlaylist ? "Reading playlist details..." : "Reading video details...");
    try {
      const inspectArgs = effectivePlaylist
        ? ["--flat-playlist", "--dump-single-json", "--skip-download", url]
        : ["--dump-single-json", "--skip-download", "--no-playlist", url];
      const result = await window.missionary.runTool({ tool: "yt-dlp", args: inspectArgs });
      if (result.cancelled || cancelRequestedRef.current) {
        setMessage("Preview stopped.");
        return;
      }
      if (result.code !== 0) throw new Error(result.stderr || "yt-dlp could not read this link.");
      const jsonLine = result.stdout.split(/\r?\n/).reverse().find((line) => line.trim().startsWith("{"));
      if (!jsonLine) throw new Error("The link did not return media details.");
      const details = JSON.parse(jsonLine) as {
        title?: string;
        duration?: number;
        thumbnail?: string;
        entries?: unknown[];
        playlist_count?: number;
      };
      const playlistCount = typeof details.playlist_count === "number"
        ? details.playlist_count
        : Array.isArray(details.entries)
          ? details.entries.length
          : undefined;
      setMetadata({
        title: details.title,
        duration: details.duration,
        thumbnail: details.thumbnail,
        playlistCount
      });
      setMessage(playlistCount ? "Playlist details loaded." : "Video details loaded.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not inspect the link."); setMessage("Inspection failed."); }
    finally { setCancellableJob(false); setStopping(false); setBusy(false); }
  }

  /**
   * Ensures an output folder is selected before starting a job; automatically opens the
   * native OS directory picker if the user has not chosen a folder yet (`TC10`).
   */
  async function ensureStorage(): Promise<string | undefined> {
    if (storage) return storage;
    setError("");
    setMessage("Select an output folder...");
    const selected = await window.missionary.selectStorage();
    if (!selected) {
      setError("Choose an output folder to continue.");
      setMessage("Ready");
      return undefined;
    }
    setStorage(selected);
    return selected;
  }

  /** Executes a single-video, audio-only, or batch playlist download via `yt-dlp`. */
  async function download() {
    if (!url.trim()) { setError("Paste a video or playlist link first."); return; }
    if (!toolReady("yt-dlp")) { setError("Install yt-dlp to download media."); return; }
    if (downloadFormat === "mp4" && !toolReady("ffmpeg")) { setError("Install FFmpeg to merge MP4 video and audio."); return; }
    setBusy(true);
    try {
      const targetStorage = await ensureStorage();
      if (!targetStorage) return;
      cancelRequestedRef.current = false;
      setCancellableJob(true);
      setStopping(false);
      batchRef.current = { index: 0, total: 1 };
      setError(""); setMessage(effectivePlaylist ? "Downloading playlist..." : "Downloading...");
      setProgressState({
        percent: null,
        stage: "Starting",
        detail: effectivePlaylist ? "Fetching playlist metadata..." : "Fetching media metadata...",
        message: ""
      });
      const ffmpeg = tools.find((tool) => tool.id === "ffmpeg");
      const args = buildDownloadArgs({
        url,
        storage: targetStorage,
        format: downloadFormat,
        videoResolution: quality,
        videoCodec: downloadVideoCodec,
        audioCodec: downloadAudioCodec,
        maxVideoBitrate: downloadMaxBitrate,
        audioFormat: downloadAudioFormat,
        audioBitrate: downloadAudioBitrate,
        ffmpegPath: ffmpeg?.installed ? ffmpeg.executablePath : undefined,
        playlist: effectivePlaylist
      });
      const result = await window.missionary.runTool({ tool: "yt-dlp", args, cwd: targetStorage });
      if (result.cancelled || cancelRequestedRef.current) {
        setProgressState((prev) => ({
          percent: prev?.percent ?? 0,
          stage: "Stopped",
          detail: effectivePlaylist ? "Playlist download cancelled by user." : "Download cancelled by user.",
          message: ""
        }));
        setMessage("Download stopped.");
        return;
      }
      if (result.code !== 0) throw new Error(result.stderr || "yt-dlp failed.");
      if (result.outputPath) setLastOutput(result.outputPath);
      setProgressState({
        percent: 100,
        stage: "Completed",
        detail: result.outputPath ? fileName(result.outputPath) : "Download ready",
        message: ""
      });
      setMessage(effectivePlaylist ? "Playlist download completed." : "Download completed.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Download failed."); setMessage("Download failed."); }
    finally { setCancellableJob(false); setStopping(false); setBusy(false); }
  }

  /** Executes sequential single-file or batch local conversions via `FFmpeg` or `ImageMagick`. */
  async function convert() {
    if (!inputs.length) { setError("Choose at least one input file."); return; }
    const tool: ToolId = conversionKind === "image" ? "imagemagick" : "ffmpeg";
    if (!toolReady(tool)) { setError(`Install ${tool} to convert files.`); return; }
    setBusy(true);
    try {
      const targetStorage = await ensureStorage();
      if (!targetStorage) return;
      cancelRequestedRef.current = false;
      setCancellableJob(true);
      setStopping(false);
      setError(""); setMessage(`Converting ${inputs.length} file${inputs.length === 1 ? "" : "s"}...`);
      setProgressState({ percent: 0, stage: "Starting", detail: fileName(inputs[0]), message: "" });
      for (let index = 0; index < inputs.length; index += 1) {
        if (cancelRequestedRef.current) {
          setProgressState({
            percent: (index / inputs.length) * 100,
            stage: "Stopped",
            detail: inputs.length > 1 ? `Cancelled by user (${index}/${inputs.length} completed)` : "Conversion cancelled by user.",
            message: ""
          });
          setMessage(inputs.length > 1 ? `Stopped (${index}/${inputs.length} completed).` : "Conversion stopped.");
          return;
        }
        const input = inputs[index];
        batchRef.current = { index, total: inputs.length };
        setProgressState({
          percent: (index / inputs.length) * 100,
          stage: inputs.length > 1 ? `File ${index + 1}/${inputs.length} · Starting` : "Starting",
          detail: fileName(input),
          message: ""
        });
        const output = joinStoragePath(targetStorage, fileName(replaceExtension(input, conversionFormat)));
        const args = conversionKind === "image"
          ? buildImageConvertArgs(input, output, conversionFormat, imageQuality)
          : buildVideoConvertArgs({
              input,
              output,
              format: conversionFormat,
              videoCodec: effectiveVideoCodec,
              audioCodec: effectiveAudioCodec,
              hardwareEncoder: effectiveHardwareEncoder,
              softwareEncoders,
              videoRateMode,
              videoQuality,
              videoBitrate,
              audioBitrate
            });
        const result = await window.missionary.runTool({ tool, args, cwd: targetStorage });
        if (result.cancelled || cancelRequestedRef.current) {
          setProgressState((prev) => ({
            percent: prev?.percent ?? (index / inputs.length) * 100,
            stage: "Stopped",
            detail: inputs.length > 1 ? `Cancelled by user (${index}/${inputs.length} completed)` : "Conversion cancelled by user.",
            message: ""
          }));
          setMessage(inputs.length > 1 ? `Stopped (${index}/${inputs.length} completed).` : "Conversion stopped.");
          return;
        }
        if (result.code !== 0) throw new Error(result.stderr || `${tool} failed for ${fileName(input)}.`);
        setLastOutput(output);
        setProgressState({
          percent: ((index + 1) / inputs.length) * 100,
          stage: index + 1 === inputs.length ? "Completed" : `File ${index + 1}/${inputs.length} · Done`,
          detail: fileName(output),
          message: ""
        });
      }
      setMessage("Conversion completed.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Conversion failed."); setMessage("Conversion failed."); }
    finally { batchRef.current = { index: 0, total: 1 }; setCancellableJob(false); setStopping(false); setBusy(false); }
  }

  return (
    <main>
      <header>
        <div>
          <p className="eyebrow">LOCAL MEDIA WORKBENCH · V1.0</p>
          <h1>FileMissionary</h1>
          <p className="subtitle">Private downloads and conversions powered by local tools.</p>
        </div>
        <span className="status"><i /> {message}</span>
      </header>
      <nav className="window-tabs" aria-label="Main sections">
        <button className={view === "download" ? "active" : "secondary"} onClick={() => switchView("download")}>Downloader</button>
        <button className={view === "convert" ? "active" : "secondary"} onClick={() => switchView("convert")}>Converter</button>
      </nav>
      {view === "download" ? (
        <section className="panel workspace">
          <div className="section-heading">
            <div><p className="eyebrow">QUICK DOWNLOAD</p><h2>Paste a link and go</h2></div>
            <span className="hint">Profile saved automatically</span>
          </div>
          <div className="url-row">
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") void inspectUrl(); }}
              placeholder="Paste a YouTube, playlist, or supported video link"
              aria-label="Video or playlist URL"
            />
            <button className="secondary" onClick={() => void inspectUrl()} disabled={busy}>Preview</button>
          </div>
          {metadata && (
            <div className="media-preview">
              {metadata.thumbnail && <img src={metadata.thumbnail} alt="" />}
              {metadata.title && <div><strong>{metadata.title}</strong><span>{durationLabel}</span></div>}
            </div>
          )}
          <div className="settings-toggle-row">
            <button
              type="button"
              className="secondary"
              aria-expanded={showDownloadSettings}
              aria-controls="download-settings"
              onClick={() => setShowDownloadSettings((prev) => !prev)}
            >
              {showDownloadSettings ? "Hide settings" : "Download settings"}
            </button>
            {(urlHasPlaylist || downloadPlaylist) && (
              <button
                type="button"
                className={effectivePlaylist ? "active" : "secondary"}
                disabled={purePlaylistLink}
                onClick={() => setDownloadPlaylist((prev) => !prev)}
                title={purePlaylistLink ? "Dedicated playlist links always download as a playlist" : "Toggle batch playlist downloading"}
              >
                {effectivePlaylist ? "Playlist: On" : "Playlist: Off"}
              </button>
            )}
            <span className="settings-summary">{downloadSummary}</span>
          </div>
          {showDownloadSettings && (
            <div id="download-settings" className="field-grid">
              <label>
                Output format
                <select value={downloadFormat} onChange={(event) => setDownloadFormat(event.target.value as DownloadFormat)}>
                  <option value="mp4">MP4 video</option>
                  <option value="mp3">Audio only</option>
                </select>
              </label>
              <label>
                Playlist handling
                <select
                  value={effectivePlaylist ? "playlist" : "single"}
                  disabled={purePlaylistLink}
                  onChange={(event) => setDownloadPlaylist(event.target.value === "playlist")}
                >
                  <option value="single">Single video only</option>
                  <option value="playlist">Full playlist (batch download)</option>
                </select>
              </label>
              {downloadFormat === "mp4" ? (
                <>
                  <label>
                    Quality
                    <select value={quality} onChange={(event) => setQuality(event.target.value)}>
                      <option value="best">Best available</option>
                      <option value="2160">Up to 4K</option>
                      <option value="1080">Up to 1080p</option>
                      <option value="720">Up to 720p</option>
                    </select>
                  </label>
                  <label>
                    Video codec
                    <select value={downloadVideoCodec} onChange={(event) => setDownloadVideoCodec(event.target.value as DownloadVideoCodec)}>
                      <option value="auto">Auto (H.264 compatible)</option>
                      <option value="h264">H.264 (AVC)</option>
                      <option value="h265">H.265 (HEVC)</option>
                      <option value="vp9">VP9</option>
                      <option value="av1">AV1</option>
                    </select>
                  </label>
                  <label>
                    Audio codec
                    <select value={downloadAudioCodec} onChange={(event) => setDownloadAudioCodec(event.target.value as DownloadAudioCodec)}>
                      <option value="auto">Auto (AAC compatible)</option>
                      <option value="aac">AAC (MP4A)</option>
                      <option value="opus">Opus</option>
                    </select>
                  </label>
                  <QualitySlider
                    label="Max stream bitrate"
                    valueLabel={downloadMaxBitrate >= UNLIMITED_DOWNLOAD_BITRATE_KBPS ? "Unlimited (best)" : `Up to ${formatBitrateLabel(downloadMaxBitrate)}`}
                    value={downloadMaxBitrate}
                    min={500}
                    max={UNLIMITED_DOWNLOAD_BITRATE_KBPS}
                    step={500}
                    minLabel="500 kbps"
                    maxLabel="Unlimited"
                    onChange={setDownloadMaxBitrate}
                  />
                </>
              ) : (
                <>
                  <label>
                    Audio codec
                    <select value={downloadAudioFormat} onChange={(event) => setDownloadAudioFormat(event.target.value as DownloadAudioFormat)}>
                      <option value="mp3">MP3</option>
                      <option value="m4a">AAC (M4A)</option>
                      <option value="opus">Opus</option>
                      <option value="flac">FLAC (lossless)</option>
                      <option value="wav">WAV (uncompressed)</option>
                    </select>
                  </label>
                  <QualitySlider
                    label="Audio bitrate"
                    valueLabel={losslessDownloadAudio ? "Lossless" : `${downloadAudioBitrate} kbps`}
                    value={downloadAudioBitrate}
                    min={64}
                    max={320}
                    step={32}
                    minLabel={losslessDownloadAudio ? "Lossless codec" : "64 kbps (smaller)"}
                    maxLabel={losslessDownloadAudio ? "Full fidelity" : "320 kbps (best)"}
                    disabled={losslessDownloadAudio}
                    onChange={setDownloadAudioBitrate}
                  />
                </>
              )}
            </div>
          )}
          <div className="run-actions">
            <button onClick={() => void download()} disabled={busy}>
              Download {effectivePlaylist ? "Playlist " : ""}{downloadFormat === "mp4" ? "MP4" : downloadAudioFormat.toUpperCase()}
            </button>
            {cancellableJob && (
              <button type="button" className="danger-button" onClick={() => void emergencyStop()} disabled={stopping}>
                {stopping ? "Stopping..." : "■ Stop"}
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="panel workspace">
          <div className="section-heading">
            <div><p className="eyebrow">LOCAL CONVERTER</p><h2>Convert files in batches</h2></div>
            <span className="hint">No internet required</span>
          </div>
          <div className="operation-tabs">
            <button className={conversionKind === "video" ? "active" : "secondary"} onClick={() => switchConversionKind("video")}>Video / audio</button>
            <button className={conversionKind === "image" ? "active" : "secondary"} onClick={() => switchConversionKind("image")}>Images</button>
          </div>
          <div className="file-picker">
            <div>
              <strong>{inputs.length ? `${inputs.length} file${inputs.length === 1 ? "" : "s"} selected` : "No files selected"}</strong>
              {inputs.length > 0 && <small>{inputs.map(fileName).join(", ")}</small>}
            </div>
            <button className="secondary" onClick={async () => setInputs(await window.missionary.selectFiles())}>Choose files</button>
          </div>
          <div className="field-grid">
            <label>
              Output format
              <select value={conversionFormat} onChange={(event) => setConversionFormat(event.target.value)}>
                {(conversionKind === "image" ? IMAGE_FORMATS : VIDEO_FORMATS).map((format) => (
                  <option key={format} value={format}>{FORMAT_OPTION_LABELS[format] ?? format}</option>
                ))}
              </select>
            </label>
            {conversionKind === "image" ? (
              <QualitySlider
                label="Image quality"
                valueLabel={lossyImage ? `${imageQuality}%` : "Lossless"}
                value={imageQuality}
                min={1}
                max={100}
                minLabel={lossyImage ? "1% (smallest)" : "Lossless format"}
                maxLabel={lossyImage ? "100% (best)" : "JPG / WebP only"}
                disabled={!lossyImage}
                onChange={setImageQuality}
              />
            ) : audioOnlyConversion ? (
              <>
                <label>
                  Audio codec
                  <select value={conversionFormat} disabled>
                    <option value={conversionFormat}>{AUDIO_ONLY_CODEC_LABELS[conversionFormat] ?? conversionFormat.toUpperCase()}</option>
                  </select>
                </label>
                <QualitySlider
                  label="Audio bitrate"
                  valueLabel={losslessAudioOnlyConversion ? "Lossless" : `${audioBitrate} kbps`}
                  value={audioBitrate}
                  min={64}
                  max={320}
                  step={32}
                  minLabel={losslessAudioOnlyConversion ? "Lossless codec" : "64 kbps (smaller)"}
                  maxLabel={losslessAudioOnlyConversion ? "Full fidelity" : "320 kbps (best)"}
                  disabled={losslessAudioOnlyConversion}
                  onChange={setAudioBitrate}
                />
              </>
            ) : (
              <>
                <label>
                  Video codec
                  <select value={effectiveVideoCodec} onChange={(event) => setVideoCodec(event.target.value as ConvertVideoCodec)}>
                    {availableVideoCodecs.map((codec) => (
                      <option key={codec} value={codec}>
                        {codec === "auto" && conversionFormat === "webm" ? "Automatic (VP9)" : VIDEO_CODEC_LABELS[codec]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Hardware encoder
                  <select
                    value={effectiveHardwareEncoder}
                    disabled={matchingHardwareEncoders.length === 0}
                    onChange={(event) => setHardwareEncoder(event.target.value)}
                  >
                    <option value="auto">
                      {effectiveVideoCodec === "copy" ? "Stream copy (no encoder)" : "Automatic (local CPU)"}
                    </option>
                    {matchingHardwareEncoders.map((encoder) => <option key={encoder} value={encoder}>{encoder} (hardware)</option>)}
                  </select>
                </label>
                <label>
                  Audio codec
                  <select value={effectiveAudioCodec} onChange={(event) => setAudioCodec(event.target.value as ConvertAudioCodec)}>
                    {availableAudioCodecs.map((codec) => (
                      <option key={codec} value={codec}>
                        {codec === "auto" && conversionFormat === "webm" ? "Automatic (Opus)" : AUDIO_CODEC_LABELS[codec]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Video rate control
                  <select
                    value={videoRateMode}
                    disabled={effectiveVideoCodec === "copy"}
                    onChange={(event) => setVideoRateMode(event.target.value as VideoRateMode)}
                  >
                    <option value="quality">Constant quality (%)</option>
                    <option value="bitrate">Target bitrate (kbps)</option>
                  </select>
                </label>
                {videoRateMode === "bitrate" && effectiveVideoCodec !== "copy" ? (
                  <QualitySlider
                    label="Video bitrate"
                    valueLabel={formatBitrateLabel(videoBitrate)}
                    value={videoBitrate}
                    min={500}
                    max={MAX_VIDEO_BITRATE_KBPS}
                    step={250}
                    minLabel="500 kbps"
                    maxLabel="20 Mbps"
                    onChange={setVideoBitrate}
                  />
                ) : (
                  <QualitySlider
                    label="Video quality"
                    valueLabel={effectiveVideoCodec === "copy" ? "Stream copy" : streamCopyVideo ? "100% (Stream copy)" : `${videoQuality}%`}
                    value={videoQuality}
                    min={1}
                    max={100}
                    minLabel={effectiveVideoCodec === "copy" ? "Original video" : "1% (smallest)"}
                    maxLabel={effectiveVideoCodec === "copy" ? "No re-encode" : conversionFormat === "webm" || effectiveVideoCodec !== "auto" || effectiveHardwareEncoder !== "auto" ? "100% (best)" : "100% (copy)"}
                    disabled={effectiveVideoCodec === "copy"}
                    onChange={setVideoQuality}
                  />
                )}
                <QualitySlider
                  label="Audio bitrate"
                  valueLabel={streamCopyAudio ? "Original (copied)" : losslessConvertAudio ? "Lossless" : `${audioBitrate} kbps`}
                  value={audioBitrate}
                  min={64}
                  max={320}
                  step={32}
                  minLabel={losslessConvertAudio ? "Lossless codec" : "64 kbps"}
                  maxLabel={losslessConvertAudio ? "Full fidelity" : "320 kbps"}
                  disabled={streamCopyAudio || losslessConvertAudio}
                  onChange={setAudioBitrate}
                />
              </>
            )}
          </div>
          <div className="run-actions">
            <button onClick={() => void convert()} disabled={busy}>
              Convert {inputs.length || ""} file{inputs.length === 1 ? "" : "s"}
            </button>
            {cancellableJob && (
              <button type="button" className="danger-button" onClick={() => void emergencyStop()} disabled={stopping}>
                {stopping ? "Stopping..." : "■ Stop"}
              </button>
            )}
          </div>
        </section>
      )}
      <section className="panel storage">
        <div>
          <p className="eyebrow">OUTPUT DIRECTORY</p>
          <strong>{storage || "No output folder selected (prompts on run)"}</strong>
          <small>All results are saved locally here; no hosted upload is used.</small>
        </div>
        <button onClick={async () => { const selected = await window.missionary.selectStorage(); if (selected) setStorage(selected); }}>
          Choose folder
        </button>
      </section>
      {progressState && (
        <section className="panel progress-area" aria-live="polite">
          <div className="progress-header">
            <span className="progress-stage">{progressState.stage}</span>
            <div className="progress-header-right">
              <span className="progress-percent">
                {progressState.percent === null ? "Working..." : `${Math.round(progressState.percent)}%`}
              </span>
              {cancellableJob && (
                <button type="button" className="danger-button compact" onClick={() => void emergencyStop()} disabled={stopping}>
                  {stopping ? "Stopping..." : "■ Stop"}
                </button>
              )}
            </div>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressState.percent === null ? undefined : Math.round(progressState.percent)}
          >
            {progressState.percent === null ? (
              <div className="is-indeterminate" />
            ) : (
              <div style={{ width: `${Math.min(100, Math.max(0, progressState.percent))}%` }} />
            )}
          </div>
          <small>{(progressState.detail || progressState.message).slice(0, 140)}</small>
        </section>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {lastOutput && (
        <div className="output-actions">
          <span>Output ready: {lastOutput}</span>
          <button onClick={() => void window.missionary.openPath(lastOutput)}>Open</button>
          <button className="secondary" onClick={() => void window.missionary.showPath(lastOutput)}>Show in folder</button>
        </div>
      )}
      <section className="tools-section">
        <div className={`section-heading tools-heading${showToolchain ? "" : " is-collapsed"}`}>
          <div>
            <p className="eyebrow">LOCAL COMPONENTS</p>
            <div className="tools-heading-title">
              <h2>Toolchain</h2>
              {tools.length > 0 && (
                <span className="tools-summary">
                  {tools.filter((tool) => tool.installed).length}/{tools.length} ready
                </span>
              )}
            </div>
          </div>
          <div className="tools-header-actions">
            {showToolchain && (
              <button className="secondary" onClick={() => void refresh()}>Refresh</button>
            )}
            <button
              className="secondary"
              aria-expanded={showToolchain}
              aria-controls="toolchain-grid"
              onClick={() => setShowToolchain((prev) => !prev)}
            >
              {showToolchain ? "Hide" : "Show"}
            </button>
          </div>
        </div>
        {showToolchain && (
          <div id="toolchain-grid" className="tool-grid">
            {tools.map((tool) => (
              <article className="panel tool" key={tool.id}>
                <div className="tool-title">
                  <div className={`icon ${tool.id}`}>{tool.id === "yt-dlp" ? "↓" : tool.id === "ffmpeg" ? "▶" : "✦"}</div>
                  <div><h3>{tool.label}</h3><span>{tool.version}</span></div>
                  <b className={tool.installed ? "installed" : "missing"}>{tool.installed ? "READY" : "NOT INSTALLED"}</b>
                </div>
                <p className="license">{tool.license}</p>
                <p className="note">{tool.note}</p>
                <div className="tool-actions">
                  <a href={tool.source} target="_blank" rel="noreferrer">Source ↗</a>
                  {tool.installed && tool.id === "yt-dlp" ? (
                    <button className="secondary" disabled={busy} onClick={() => void update(tool.id)}>
                      Update yt-dlp
                    </button>
                  ) : (
                    <button disabled={tool.installed || busy} onClick={() => void install(tool.id)}>
                      {tool.installed ? "Installed" : "Install locally"}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="about-section">
        <div className={`section-heading tools-heading${showAbout ? "" : " is-collapsed"}`}>
          <div>
            <p className="eyebrow">LICENSES & ATTRIBUTION</p>
            <div className="tools-heading-title">
              <h2>About FileMissionary</h2>
              <span className="tools-summary">v1.0.0</span>
            </div>
          </div>
          <div className="tools-header-actions">
            <button
              className="secondary"
              aria-expanded={showAbout}
              aria-controls="about-panel"
              onClick={() => setShowAbout((prev) => !prev)}
            >
              {showAbout ? "Hide" : "Show"}
            </button>
          </div>
        </div>
        {showAbout && (
          <div id="about-panel" className="panel about-panel">
            <p className="about-summary">
              FileMissionary v1.0.0 is a local-first desktop application built with Electron, React, and Vite. Media
              downloads and file conversions execute strictly on your device without uploading user files to external
              services.
            </p>
            <div className="license-grid">
              {THIRD_PARTY_NOTICES.map((item) => (
                <article className="license-card" key={item.name}>
                  <div className="license-card-header">
                    <strong>{item.name}</strong>
                    <span>{item.license}</span>
                  </div>
                  <p>{item.role}</p>
                  <a href={item.url} target="_blank" rel="noreferrer">{item.url} ↗</a>
                </article>
              ))}
            </div>
            <p className="about-footnote">
              Third-party binaries are distributed under their respective open-source licenses. See{" "}
              <b>THIRD-PARTY-NOTICES.txt</b> in the application package for full distribution notices.
            </p>
          </div>
        )}
      </section>
      <footer>Third-party binaries are local and separately licensed. Review <b>THIRD-PARTY-NOTICES.txt</b> before distribution.</footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
