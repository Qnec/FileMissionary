/**
 * @fileoverview Context-isolated Electron preload script.
 *
 * Security Architecture:
 * The renderer runs with `contextIsolation: true` and `nodeIntegration: false`, so web
 * UI code cannot import `node:child_process` or `node:fs`. This preload script exposes a
 * minimal, strictly typed `window.missionary` facade mapped 1-to-1 to main-process IPC
 * handlers (`ipcMain.handle`) plus a disposable `tools:progress` event subscription.
 */

import { contextBridge, ipcRenderer } from "electron";
import type { ProcessResult, ToolCommand, ToolId, ToolProgress, ToolStatus } from "./shared";

contextBridge.exposeInMainWorld("missionary", {
  /** Queries installation status and resolved paths for yt-dlp, FFmpeg, and ImageMagick. */
  listTools: (): Promise<ToolStatus[]> => ipcRenderer.invoke("tools:list"),

  /** Downloads and installs a missing backend CLI binary into the app's local tools folder. */
  installTool: (id: ToolId): Promise<ToolStatus> => ipcRenderer.invoke("tools:install", id),

  /** Force-updates an existing local tool binary (such as yt-dlp) to its latest upstream release. */
  updateTool: (id: ToolId): Promise<ToolStatus> => ipcRenderer.invoke("tools:update", id),

  /** Opens the native OS directory picker and returns the chosen output directory path. */
  selectStorage: (): Promise<string | undefined> => ipcRenderer.invoke("storage:select"),

  /** Opens the native OS single-file picker and returns the selected file path. */
  selectFile: (): Promise<string | undefined> => ipcRenderer.invoke("file:select"),

  /** Opens the native OS multi-file picker for single or batch local conversion workflows. */
  selectFiles: (): Promise<string[]> => ipcRenderer.invoke("files:select"),

  /** Probes FFmpeg for available GPU hardware video encoders on the current machine. */
  getHardwareEncoders: (): Promise<string[]> => ipcRenderer.invoke("hardware:encoders"),

  /** Probes FFmpeg for available CPU software video/audio encoders on the current machine. */
  getSoftwareEncoders: (): Promise<string[]> => ipcRenderer.invoke("software:encoders"),

  /** Opens a completed output file in the user's default OS media/image viewer. */
  openPath: (path: string): Promise<void> => ipcRenderer.invoke("path:open", path),

  /** Highlights a completed output file inside Windows Explorer or macOS Finder. */
  showPath: (path: string): Promise<void> => ipcRenderer.invoke("path:show", path),

  /** Executes a validated CLI command through the main-process `CliToolAdapter` layer. */
  runTool: (command: ToolCommand): Promise<ProcessResult> => ipcRenderer.invoke("tools:run", command),

  /** Immediately terminates any active download or conversion subprocess tree (Emergency Stop). */
  cancelTool: (): Promise<boolean> => ipcRenderer.invoke("tools:cancel"),

  /**
   * Subscribes to live CLI progress events streamed from active child processes.
   * @returns An unsubscribe cleanup callback suitable for React `useEffect` teardown.
   */
  onProgress: (callback: (progress: ToolProgress) => void): (() => void) => {
    // Wrap the listener so the raw Electron IpcRendererEvent object never leaks into the renderer.
    const listener = (_event: Electron.IpcRendererEvent, progress: ToolProgress) => callback(progress);
    ipcRenderer.on("tools:progress", listener);
    return () => ipcRenderer.removeListener("tools:progress", listener);
  }
});
