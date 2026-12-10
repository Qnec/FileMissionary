# FileMissionary — Architecture & Design Reference

## 1. Process & Security Boundary

FileMissionary enforces strict process separation between its user interface and local operating-system resources:

```mermaid
flowchart LR
  subgraph Renderer["React Renderer (src/ — Context-Isolated, No Node.js)"]
    UI["App Workbench (src/main.tsx)"]
    Args["Pure CLI Builders (src/conversion-args.ts)"]
    Paths["Cross-Platform Paths (src/media-paths.ts)"]
  end

  subgraph Bridge["Preload Facade (electron/preload.ts)"]
    API["window.missionary (Typed IPC Bridge)"]
  end

  subgraph Main["Electron Main Process (electron/)"]
    IPC["IPC Handlers (electron/main.ts)"]
    Adapters["CliToolAdapter Hierarchy (electron/tool-adapter.ts)"]
    Parsers["BaseProgressParser Hierarchy (electron/progress-parser.ts)"]
    Manager["Binary Discovery & Installer (electron/tool-manager.ts)"]
  end

  subgraph Binaries["Local Open-Source CLI Tools"]
    YT["yt-dlp"]
    FF["FFmpeg (LGPL)"]
    IM["ImageMagick"]
  end

  UI --> Args
  UI --> Paths
  UI <-->|"ipcRenderer.invoke / tools:progress"| API
  API <--> IPC
  IPC --> Manager
  IPC --> Adapters
  Adapters --> Parsers
  Adapters --> YT
  Adapters --> FF
  Adapters --> IM
```

- **Context Isolation:** `BrowserWindow` launches with `contextIsolation: true` and `nodeIntegration: false`.
- **Injection-Safe Spawning:** `CliToolAdapter.execute()` invokes `child_process.spawn(executablePath, args, { windowsHide: true })` without a shell, so user-provided URLs and filenames with spaces or special characters cannot trigger shell injection.

---

## 2. Object-Oriented Class Hierarchies & Design Patterns

```mermaid
classDiagram
  class CliToolAdapter {
    <<abstract>>
    +toolId: ToolId*
    +activeJobCount: number
    +createProgressParser(): BaseProgressParser*
    +getStatus(): ToolStatus
    +execute(args, cwd, onProgress): Promise~ProcessResult~
    +cancelActive(): boolean
    +formatDiagnosticError(stderr, exitCode): string
    #resolveVerifiedExecutable(): string
    #validateWorkingDirectory(cwd): void
    #extractOutputPath(stdout): string
  }

  class YtDlpAdapter {
    +toolId = "yt-dlp"
    +withRemoteChallengeSolver(args): string[]
    +createProgressParser(): YtDlpProgressParser
    #extractOutputPath(stdout): string
  }

  class FfmpegAdapter {
    +toolId = "ffmpeg"
    +detectEncoders(candidates): Promise~string[]~
    +createProgressParser(): FfmpegProgressParser
  }

  class ImageMagickAdapter {
    +toolId = "imagemagick"
    +createProgressParser(): ImageMagickProgressParser
  }

  class BaseProgressParser {
    <<abstract>>
    +toolId: ToolId*
    +push(chunk): ToolProgress[]
    #clampPercent(value): number
    #parseLine(line): ToolProgress*
  }

  class YtDlpProgressParser
  class FfmpegProgressParser
  class ImageMagickProgressParser

  CliToolAdapter <|-- YtDlpAdapter
  CliToolAdapter <|-- FfmpegAdapter
  CliToolAdapter <|-- ImageMagickAdapter
  BaseProgressParser <|-- YtDlpProgressParser
  BaseProgressParser <|-- FfmpegProgressParser
  BaseProgressParser <|-- ImageMagickProgressParser
  CliToolAdapter ..> BaseProgressParser : instantiates
```

- **Adapter / Wrapper Pattern (`electron/tool-adapter.ts`):** Wraps `yt-dlp`, `FFmpeg`, and `ImageMagick` behind a unified execution, error-diagnostic, and process-cancellation contract.
- **Observer / Event-Driven Pattern (`electron/progress-parser.ts`, `electron/preload.ts`):** Buffers chunked `stdout`/`stderr` streams across `\r` and `\n` boundaries and emits normalized `ToolProgress` updates over the `tools:progress` IPC channel.
- **Facade Pattern (`src/conversion-args.ts`, `src/main.tsx`):** Exposes one-click quick downloads and single-select conversions by default while collapsing multi-flag codec, encoder, rate-control, and toolchain controls behind optional toggles.

---

## 3. Execution & Emergency Stop Lifecycle

```mermaid
sequenceDiagram
  participant User
  participant Renderer as React UI (src/main.tsx)
  participant Main as IPC & CliToolAdapter
  participant Proc as CLI Process Tree (yt-dlp / ffmpeg / magick)

  User->>Renderer: Click Download / Convert
  Renderer->>Renderer: ensureStorage() (prompts if unselected)
  Renderer->>Main: window.missionary.runTool({ tool, args, cwd })
  Main->>Proc: spawn(executablePath, args)
  loop Live stdout / stderr chunks
    Proc-->>Main: chunk
    Main-->>Renderer: tools:progress ({ percent, stage, detail })
  end
  alt Emergency Stop clicked
    User->>Renderer: Click ■ Stop
    Renderer->>Main: window.missionary.cancelTool()
    Main->>Proc: terminateProcessTree() (taskkill /T /F or SIGTERM)
    Main-->>Renderer: { cancelled: true }
    Renderer-->>User: Stage = "Stopped" (aborts remaining batch items)
  else Normal completion
    Proc-->>Main: exit code 0
    Main-->>Renderer: { code: 0, outputPath }
    Renderer-->>User: Stage = "Completed" + Open / Show in folder
  end
```
