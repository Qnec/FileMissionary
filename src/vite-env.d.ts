/**
 * @fileoverview Ambient TypeScript declaration for the context-isolated `window.missionary`
 * bridge injected by `electron/preload.ts`.
 *
 * Keeping this global augmentation synchronized with `preload.ts` gives React components
 * strict type-checking and IDE autocompletion across every main-process IPC capability.
 */

import type { ProcessResult, ToolCommand, ToolId, ToolProgress, ToolStatus } from "../electron/shared";

declare global {
  interface Window {
    missionary: {
      /** Lists installation status, resolved paths, and licenses for yt-dlp, FFmpeg, and ImageMagick. */
      listTools(): Promise<ToolStatus[]>;
      /** Installs a missing CLI binary into FileMissionary's user-scoped local tools directory. */
      installTool(id: ToolId): Promise<ToolStatus>;
      /** Force-updates a locally installed CLI binary (such as yt-dlp) to its latest upstream release. */
      updateTool(id: ToolId): Promise<ToolStatus>;
      /** Opens the native OS folder selection dialog and returns the chosen output directory. */
      selectStorage(): Promise<string | undefined>;
      /** Opens the native OS single-file selection dialog. */
      selectFile(): Promise<string | undefined>;
      /** Opens the native OS multi-file selection dialog for single or batch conversions. */
      selectFiles(): Promise<string[]>;
      /** Returns GPU hardware video encoders supported by the installed FFmpeg build. */
      getHardwareEncoders(): Promise<string[]>;
      /** Returns CPU software video/audio encoders supported by the installed FFmpeg build. */
      getSoftwareEncoders(): Promise<string[]>;
      /** Opens a finished output file in the default OS media/image application. */
      openPath(path: string): Promise<void>;
      /** Reveals a finished output file inside Windows Explorer or macOS Finder. */
      showPath(path: string): Promise<void>;
      /** Spawns a validated CLI command through the main-process `CliToolAdapter` layer. */
      runTool(command: ToolCommand): Promise<ProcessResult>;
      /** Emergency Stop: terminates all running CLI subprocess trees immediately. */
      cancelTool(): Promise<boolean>;
      /** Subscribes to live CLI progress updates and returns an unsubscribe cleanup function. */
      onProgress(callback: (progress: ToolProgress) => void): () => void;
    };
  }
}

export {};
