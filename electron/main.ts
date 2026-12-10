/**
 * @fileoverview Electron main-process entry point.
 *
 * Responsibilities:
 * 1. Manages the native `BrowserWindow` lifecycle across Windows and macOS (`darwin`).
 * 2. Hosts all privileged OS integrations: native file/folder dialogs, file explorer
 *    shell integration (`shell.openPath`, `shell.showItemInFolder`), and local binary management.
 * 3. Dispatches media download and conversion commands polymorphically through
 *    `CliToolAdapter` subclasses while forwarding live `ToolProgress` updates over IPC.
 */

import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { join } from "node:path";
import type { ToolCommand } from "./shared";
import { cancelAllActiveTools, getFfmpegAdapter, getToolAdapter } from "./tool-adapter";
import { getToolStatuses, installTool, updateTool } from "./tool-manager";

/** Active primary application window reference. */
let window: BrowserWindow | undefined;

/**
 * Instantiates the main application window with a hardened web security profile
 * (`contextIsolation: true`, `nodeIntegration: false`) and loads either the live
 * Vite dev server (`VITE_DEV_SERVER_URL`) or the compiled renderer bundle.
 */
function createWindow(): void {
  window = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 850,
    minHeight: 600,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  // In development mode, connect to Vite HMR; in packaged builds, load local dist-renderer HTML.
  if (devUrl) {
    void window.loadURL(devUrl);
  } else {
    void window.loadFile(join(__dirname, "..", "dist-renderer", "index.html"));
  }
}

// Wait for Electron's app runtime initialization before opening BrowserWindows.
app.whenReady().then(() => {
  createWindow();

  // macOS convention: clicking the Dock icon re-creates a window if all windows were closed.
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Quit the process when all windows close on Windows/Linux; keep menu bar resident on macOS.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---------------------------------------------------------------------------
// IPC Handlers — Toolchain Discovery & Lifecycle
// ---------------------------------------------------------------------------

ipcMain.handle("tools:list", () => getToolStatuses());
ipcMain.handle("tools:install", async (_event, id) => installTool(id));
ipcMain.handle("tools:update", async (_event, id) => updateTool(id));

// ---------------------------------------------------------------------------
// IPC Handlers — Native OS File & Directory Pickers
// ---------------------------------------------------------------------------

ipcMain.handle("storage:select", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  return result.canceled ? undefined : result.filePaths[0];
});

ipcMain.handle("file:select", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile"] });
  return result.canceled ? undefined : result.filePaths[0];
});

ipcMain.handle("files:select", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
  return result.canceled ? [] : result.filePaths;
});

// ---------------------------------------------------------------------------
// IPC Handlers — FFmpeg Hardware & Software Encoder Capabilities
// ---------------------------------------------------------------------------

ipcMain.handle("hardware:encoders", () =>
  getFfmpegAdapter().detectEncoders([
    "h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox",
    "hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox",
    "av1_nvenc", "av1_qsv", "av1_amf"
  ])
);

ipcMain.handle("software:encoders", () =>
  getFfmpegAdapter().detectEncoders([
    "libx264", "libopenh264", "libx265", "libsvtav1", "libaom-av1",
    "libvpx-vp9", "libvpx", "mpeg4", "libopus", "libvorbis", "libmp3lame", "flac", "aac"
  ])
);

// ---------------------------------------------------------------------------
// IPC Handlers — OS File Explorer Integration & Subprocess Execution
// ---------------------------------------------------------------------------

ipcMain.handle("path:open", async (_event, path: string) => {
  // shell.openPath returns an empty string on success or an error description on failure.
  const error = await shell.openPath(path);
  if (error) throw new Error(error);
});

ipcMain.handle("path:show", (_event, path: string) => shell.showItemInFolder(path));

ipcMain.handle("tools:run", async (event, command: ToolCommand) => {
  // Polymorphically resolve the concrete CliToolAdapter subclass for the requested tool.
  const adapter = getToolAdapter(command.tool);
  return adapter.execute(command.args, command.cwd, (progress) => {
    event.sender.send("tools:progress", progress);
  });
});

ipcMain.handle("tools:cancel", () => cancelAllActiveTools());
