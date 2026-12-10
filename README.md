# FileMissionary (v1.0.0)

FileMissionary is a local-first desktop application built with **Electron**, **React**, **TypeScript**, and **Vite** that unifies media downloading and local file conversion in a single interface without uploading user files to third-party web services. It wraps [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/), and [ImageMagick](https://imagemagick.org/) behind a context-isolated Electron IPC bridge.

## Features (v1.0.0)

- **Media & Playlist Downloader (`yt-dlp`):**
  - Quick and advanced MP4 video downloads up to 4K (`2160p`) and audio-only downloads (`MP3`, `M4A`, `Opus`, `FLAC`, `WAV`).
  - Video codec (`H.264`, `H.265`, `VP9`, `AV1`), audio codec (`AAC`, `Opus`), max stream bitrate, and audio bitrate (`64–320 kbps`) controls.
  - Single-video and batch **playlist** downloading with live per-item progress reporting.
- **Local Image & Media Converter (`ImageMagick` & `FFmpeg`):**
  - Single and sequential batch image conversion (`PNG`, `JPG/JPEG`, `WebP`, `TIFF`, including `HEIC` input support) with lossy quality slider (`1–100%`).
  - Single and sequential batch video/audio conversion (`MP4`, `MKV`, `WebM`, `MOV`) and audio conversion/extraction (`MP3`, `M4A`, `Opus`, `FLAC`, `WAV`).
  - Hardware (`NVENC`, `QuickSync`, `AMF`, `VideoToolbox`) and software encoder detection, stream-copy passthrough at 100% auto quality, and target bitrate or constant-quality modes.
- **Usability & Safety Defaults:**
  - Advanced download settings and Toolchain/About panels collapsed by default to reduce clutter.
  - Output directory panel positioned at the bottom of the workflow with an automatic folder-selection prompt when unselected.
  - Immediate **Emergency Stop (`■ Stop`)** button to terminate accidental playlist downloads, long video transcodes, or multi-file batch queues cleanly.
  - Native OS file explorer actions (`Open`, `Show in folder`) and explicit CLI diagnostic error reporting without crashing the Electron window.

## Supported Platforms (v1.0.0)

- **Windows 10/11 (`x86-64`):** Standalone NSIS installer (`FileMissionary-Setup-1.0.0.exe`) and portable executable. Backend tools can be installed directly inside the app's **Toolchain** section into `%LOCALAPPDATA%\LocalFileMissionary\tools`.
- **macOS (Apple Silicon `arm64` / Homebrew):** Standalone disk image (`FileMissionary-1.0.0-arm64.dmg`). Automatically detects Homebrew binaries in `/opt/homebrew/bin` and `/usr/local/bin`:
  ```bash
  brew install yt-dlp ffmpeg imagemagick
  ```

### Known Limitations (Deferred to v2.0)

- **Linux Support:** Excluded from the v1.0 verified support matrix due to packaged Electron/Vite blank-window issues observed on Linux during release testing.
- **Video Segment Slider:** Time-range trimming during downloads is deferred to v2.0.
- **Sequential Batch Processing:** Multi-file conversion and playlist queues execute sequentially rather than in parallel.

## Developer / Source Setup

### Prerequisites

- [Node.js 22 or newer](https://nodejs.org/) (includes `npm`)
- On macOS: `brew install yt-dlp ffmpeg imagemagick` (on Windows, tools can be installed from the in-app **Toolchain** panel)

### Install & Run in Development

```bash
npm ci
npm run dev
```

### Automated Verification (`npm test`)

```bash
npm test
```

`npm test` executes the full quality gate:
1. `npm run typecheck` — TypeScript strict compiler verification (`tsc -p tsconfig.json --noEmit`)
2. `npm run lint` — ESLint 9 + `typescript-eslint` strict checks (`eslint.config.mjs`)
3. `vitest run` — Automated unit test suite (`src/*.test.ts`)
4. `npm run build` — Production Vite renderer (`dist-renderer/`) and Electron main/preload (`dist-electron/`) builds

### Build Standalone Packages

```bash
# Windows installer & portable exe (outputs to release/)
npm run dist:win

# macOS .dmg & .zip (outputs to release/)
npm run dist:mac
```

## Architecture & Repository Documentation

- `electron/main.ts` & `electron/preload.ts` — Electron entry process and context-isolated `window.missionary` IPC bridge.
- `electron/tool-adapter.ts` — Object-oriented `CliToolAdapter` base class and `YtDlpAdapter`, `FfmpegAdapter`, and `ImageMagickAdapter` subclasses encapsulating process execution and error diagnostics.
- `electron/progress-parser.ts` — `BaseProgressParser` abstract class and `YtDlpProgressParser`, `FfmpegProgressParser`, and `ImageMagickProgressParser` subclasses for live CLI progress streaming.
- `electron/tool-manager.ts` — Cross-platform binary discovery (local tools directory + macOS Homebrew / system `PATH`) and HTTPS downloader with SHA-256 verification.
- `src/conversion-args.ts` & `src/media-paths.ts` — Pure CLI flag builders and cross-platform path helpers.
- `src/main.tsx` — React workbench UI (Downloader, Converter, Toolchain, and About/Licenses panels).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture, security boundary, OOD class diagrams, and IPC execution/cancellation sequence diagrams.
- [docs/CODING_STANDARDS.md](docs/CODING_STANDARDS.md) — Team TypeScript/React naming, typing, and comment conventions.
- [docs/TEAM_AGREEMENT.md](docs/TEAM_AGREEMENT.md) — Team TRIZ governance and pull-request review rules.

## Third-Party Open-Source Licenses

FileMissionary integrates the following open-source components in compliance with their respective licenses (also displayed in the in-app **About FileMissionary** section and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)):

- **Electron** — MIT License ([electronjs.org](https://www.electronjs.org/))
- **React & React DOM** — MIT License ([react.dev](https://react.dev/))
- **yt-dlp** — Unlicense ([github.com/yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp))
- **FFmpeg** — LGPL-2.1-or-later for LGPL builds ([ffmpeg.org](https://ffmpeg.org/))
- **ImageMagick** — ImageMagick License ([imagemagick.org](https://imagemagick.org/))

Read [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) before redistributing any packaged binaries.
