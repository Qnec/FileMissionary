import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getToolStatuses, installTool } from "./tool-manager";
import { createProgressParser } from "./progress-parser";
import type { ProcessResult, ToolCommand, ToolProgress } from "./shared";

let window: BrowserWindow | undefined;
const execFileAsync = promisify(execFile);

function createWindow(): void {
  // The renderer runs with Node.js disabled for better security.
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
  // During development we load Vite; packaged apps load the built HTML file.
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadFile(join(__dirname, "..", "dist-renderer", "index.html"));
}

// Electron must finish starting before creating the first window.
app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("tools:list", () => getToolStatuses());
ipcMain.handle("tools:install", async (_event, id) => installTool(id));
// Dialogs are opened in the main process because only it can access native dialogs.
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
async function detectFfmpegEncoders(candidates: string[]): Promise<string[]> {
  // FFmpeg reports the encoders available on this particular computer.
  const ffmpeg = getToolStatuses().find((tool) => tool.id === "ffmpeg");
  if (!ffmpeg?.installed || !existsSync(ffmpeg.executablePath)) return [];
  const result = await execFileAsync(ffmpeg.executablePath, ["-hide_banner", "-encoders"]);
  return candidates.filter((encoder) => new RegExp(`(?:^|\\s)${encoder}(?:\\s|$)`, "m").test(result.stdout));
}

ipcMain.handle("hardware:encoders", () =>
  detectFfmpegEncoders([
    "h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox",
    "hevc_nvenc", "hevc_qsv", "hevc_amf", "hevc_videotoolbox",
    "av1_nvenc", "av1_qsv", "av1_amf"
  ])
);
ipcMain.handle("software:encoders", () =>
  detectFfmpegEncoders([
    "libx264", "libopenh264", "libx265", "libsvtav1", "libaom-av1",
    "libvpx-vp9", "libvpx", "mpeg4", "libopus", "libvorbis", "libmp3lame", "flac", "aac"
  ])
);
ipcMain.handle("path:open", async (_event, path: string) => {
  const error = await shell.openPath(path);
  if (error) throw new Error(error);
});
ipcMain.handle("path:show", (_event, path: string) => shell.showItemInFolder(path));
ipcMain.handle("tools:run", async (_event, command: ToolCommand) => {
  // Commands are started by the main process instead of directly by the renderer.
  const status = getToolStatuses().find((tool) => tool.id === command.tool);
  if (!status || !status.installed || !existsSync(status.executablePath)) {
    throw new Error(`${command.tool} is not installed.`);
  }
  if (command.cwd && (!existsSync(command.cwd) || !statSync(command.cwd).isDirectory())) {
    throw new Error("The selected output directory is not valid.");
  }
  return new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(status.executablePath, command.args, {
      cwd: command.cwd,
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    const stdoutParser = createProgressParser(command.tool);
    const stderrParser = createProgressParser(command.tool);
    const emit = (updates: ToolProgress[]) => {
      for (const progress of updates) {
        _event.sender.send("tools:progress", progress);
      }
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      emit(stdoutParser.push(text));
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      emit(stderrParser.push(text));
    });
    child.on("error", reject);
    child.on("close", (code) => {
      emit(stdoutParser.push("\n"));
      emit(stderrParser.push("\n"));
      // yt-dlp prints the final file path after post-processing is complete.
      const outputPath = command.tool === "yt-dlp"
        ? stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !line.startsWith("["))
            .pop()
        : undefined;
      resolve({ code: code ?? -1, stdout, stderr, outputPath });
    });
  });
});
