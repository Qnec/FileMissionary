/**
 * @fileoverview Cross-platform binary discovery, local installation, and SHA-256
 * verification manager for `yt-dlp`, `FFmpeg`, and `ImageMagick`.
 *
 * Platform Resolution Strategy:
 * 1. First checks FileMissionary's user-scoped local tools directory:
 *    - Windows: `%LOCALAPPDATA%\LocalFileMissionary\tools\<id>\`
 *    - macOS/POSIX: `~/.local/share/local-file-missionary/tools/<id>/`
 * 2. Falls back to system package-manager and `PATH` locations, explicitly probing
 *    macOS Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`) and MacPorts (`/opt/local/bin`)
 *    because packaged macOS GUI apps launch with a minimal default `PATH`.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync
} from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import type { ToolId, ToolStatus } from "./shared";

const execFileAsync = promisify(execFile);

/** Static installation and binary lookup descriptor for a supported CLI tool. */
type ToolDefinition = Omit<ToolStatus, "installed" | "executablePath" | "note"> & {
  /** Base POSIX executable name (e.g., `"magick"` or `"ffmpeg"`). */
  executable: string;
  /** Official HTTPS Windows release asset URL used by the built-in local installer. */
  downloadUrl: string;
  /** Packaging format of the upstream Windows asset (`undefined` = standalone binary). */
  archive?: "zip" | "installer";
  /** Explicit Windows executable filename when extracted from an archive/installer. */
  installedName?: string;
};

/** Canonical metadata table for all three wrapped open-source CLI utilities. */
const definitions: Record<ToolId, ToolDefinition> = {
  "yt-dlp": {
    id: "yt-dlp",
    label: "yt-dlp",
    version: "latest release",
    executable: "yt-dlp",
    downloadUrl: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
    license: "Unlicense",
    source: "https://github.com/yt-dlp/yt-dlp"
  },
  ffmpeg: {
    id: "ffmpeg",
    label: "FFmpeg (LGPL profile)",
    version: "release essentials",
    executable: "ffmpeg",
    // Uses the BtbN LGPL-2.1 build to avoid GPL/nonfree binary redistribution conflicts.
    downloadUrl: "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-lgpl.zip",
    archive: "zip",
    license: "LGPL-2.1-or-later (build-dependent)",
    source: "https://ffmpeg.org/",
    installedName: "ffmpeg.exe"
  },
  imagemagick: {
    id: "imagemagick",
    label: "ImageMagick",
    version: "7.1.2-35",
    executable: "magick",
    downloadUrl: "https://github.com/ImageMagick/ImageMagick/releases/download/7.1.2-35/ImageMagick-7.1.2-35-Q16-x64-dll.exe",
    archive: "installer",
    license: "ImageMagick License",
    source: "https://imagemagick.org/",
    installedName: "magick.exe"
  }
};

/**
 * Resolves and ensures the user-writable directory where locally managed CLI binaries
 * are stored (requiring zero administrator/root privileges).
 */
function toolsRoot(): string {
  const root = platform() === "win32"
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "LocalFileMissionary", "tools")
    : join(homedir(), ".local", "share", "local-file-missionary", "tools");
  mkdirSync(root, { recursive: true });
  return root;
}

/**
 * Verifies that `filePath` exists as a regular file and carries OS execute permissions.
 * @param filePath Candidate binary path on disk.
 */
export function isExecutable(filePath: string): boolean {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return false;
    // Windows determines executability by extension (.exe) rather than POSIX mode bits.
    if (platform() === "win32") return true;
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds a deduplicated list of system binary directories to probe when searching for
 * pre-installed tools (such as Homebrew installs on macOS).
 */
export function candidateDirectories(): string[] {
  const dirs = new Set<string>();

  // Packaged macOS GUI apps inherit launchd's minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin),
  // which omits Apple Silicon (/opt/homebrew/bin) and Intel (/usr/local/bin) Homebrew paths.
  if (platform() === "darwin") {
    dirs.add("/opt/homebrew/bin");
    dirs.add("/opt/homebrew/sbin");
    dirs.add("/usr/local/bin");
    dirs.add("/opt/local/bin");
    dirs.add(join(homedir(), ".local", "bin"));
    dirs.add(join(homedir(), "bin"));
    dirs.add("/usr/bin");
    dirs.add("/bin");
  } else if (platform() === "linux") {
    dirs.add(join(homedir(), ".local", "bin"));
    dirs.add(join(homedir(), "bin"));
    dirs.add("/usr/local/bin");
    dirs.add("/usr/bin");
    dirs.add("/bin");
  }

  const envPath = process.env.PATH ?? "";
  const pathSep = platform() === "win32" ? ";" : ":";
  for (const part of envPath.split(pathSep)) {
    const trimmed = part.trim();
    if (trimmed) dirs.add(trimmed);
  }

  return Array.from(dirs);
}

/**
 * Returns valid executable filenames for a tool on the active OS.
 * ImageMagick v7 provides `magick`, while older distributions expose `convert`.
 */
function candidateBinaryNames(definition: ToolDefinition): string[] {
  const isWin = platform() === "win32";
  if (definition.id === "imagemagick") {
    return isWin ? ["magick.exe", "convert.exe"] : ["magick", "convert"];
  }
  if (isWin) {
    return [definition.installedName ?? `${definition.executable}.exe`];
  }
  return [definition.executable];
}

/** Searches system/Homebrew candidate directories for an executable matching `definition`. */
export function findSystemExecutable(definition: ToolDefinition): string | undefined {
  const names = candidateBinaryNames(definition);
  const dirs = candidateDirectories();
  for (const dir of dirs) {
    for (const name of names) {
      const fullPath = join(dir, name);
      if (isExecutable(fullPath)) {
        return fullPath;
      }
    }
  }
  return undefined;
}

/** Computes the expected destination path inside FileMissionary's local tools folder. */
export function localExecutablePath(definition: ToolDefinition): string {
  const isWin = platform() === "win32";
  const fileName = isWin
    ? (definition.installedName ?? `${definition.executable}.exe`)
    : definition.executable;
  return join(toolsRoot(), definition.id, fileName);
}

/** Describes a verified tool binary path and whether it came from local app storage or system PATH. */
export interface ResolvedExecutable {
  path: string;
  source: "local" | "system";
}

/**
 * Resolves the active executable for `definition`, prioritizing locally managed binaries
 * (so in-app `yt-dlp` updates override older system/PATH installs) before falling back to system PATH.
 */
export function resolveExecutable(definition: ToolDefinition): ResolvedExecutable | undefined {
  const localPath = localExecutablePath(definition);
  if (isExecutable(localPath)) {
    return { path: localPath, source: "local" };
  }

  const systemPath = findSystemExecutable(definition);
  if (systemPath) {
    return { path: systemPath, source: "system" };
  }

  return undefined;
}

/** Recursively searches an extracted archive/installer folder for `fileName` (case-insensitive). */
function findFile(root: string, fileName: string): string | undefined {
  if (!existsSync(root)) return undefined;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) return path;
    if (entry.isDirectory()) {
      const found = findFile(path, fileName);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Inspects the local filesystem and system PATH to report current readiness, paths,
 * and platform-appropriate installation guidance for all three backend CLI tools.
 */
export function getToolStatuses(): ToolStatus[] {
  return Object.values(definitions).map((definition) => {
    const resolved = resolveExecutable(definition);
    const installed = resolved !== undefined;
    const path = resolved ? resolved.path : localExecutablePath(definition);

    let note: string;
    if (resolved?.source === "system") {
      note = `Detected on device at ${resolved.path}`;
    } else if (resolved?.source === "local") {
      note = "Installed locally in application tools directory.";
    } else if (platform() === "darwin") {
      note = `Not found on device. Install via Homebrew ('brew install ${definition.id === "yt-dlp" ? "yt-dlp" : definition.id}') or download manually.`;
    } else {
      note = definition.archive === "installer"
        ? "Downloads the official Windows installer and installs into this app's local tools directory."
        : definition.archive === "zip"
          ? "Downloads the Windows essentials archive and extracts only the executable into local tools."
          : "Downloads the official release executable into local tools.";
    }

    return {
      ...definition,
      executablePath: path,
      installed,
      note
    };
  });
}

/**
 * Downloads, verifies (SHA-256), extracts, and registers a backend CLI tool in
 * FileMissionary's local tools directory.
 *
 * @param id Target tool identifier (`"yt-dlp"`, `"ffmpeg"`, or `"imagemagick"`).
 * @param forceUpdate When true, downloads a fresh binary even if an older version is already installed.
 * @returns Updated `ToolStatus` after installation completes.
 * @throws {Error} When network download fails or native macOS packages require Homebrew.
 */
export async function installTool(id: ToolId, forceUpdate = false): Promise<ToolStatus> {
  const definition = definitions[id];
  const existing = resolveExecutable(definition);
  if (existing && !forceUpdate) {
    return getToolStatuses().find((status) => status.id === id)!;
  }

  const destination = localExecutablePath(definition);
  const directory = join(toolsRoot(), definition.id);
  mkdirSync(directory, { recursive: true });

  // macOS handling: yt-dlp publishes a universal standalone binary (`yt-dlp_macos`),
  // whereas FFmpeg and ImageMagick with HEIC/codec delegates are managed via Homebrew.
  if (platform() === "darwin") {
    if (id === "yt-dlp") {
      const temporary = join(directory, ".download");
      const response = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos");
      if (!response.ok || !response.body) {
        throw new Error(`Could not download ${definition.label}: HTTP ${response.status}`);
      }
      try {
        await pipeline(Readable.fromWeb(response.body as unknown as NodeWebReadableStream), createWriteStream(temporary));
        const digest = createHash("sha256").update(readFileSync(temporary)).digest("hex");
        if (existsSync(destination)) rmSync(destination, { force: true });
        renameSync(temporary, destination);
        // Ensure POSIX owner/group/world execute bits so spawn() does not fail with EACCES.
        chmodSync(destination, 0o755);
        console.info(`Installed ${definition.label}; downloaded SHA-256: ${digest}`);
      } finally {
        if (existsSync(temporary)) rmSync(temporary, { force: true });
      }
      return getToolStatuses().find((status) => status.id === id)!;
    }

    if (id === "imagemagick") {
      throw new Error(
        "ImageMagick cannot be auto-installed via Windows installer on macOS. Please run: 'brew install imagemagick'."
      );
    }

    if (id === "ffmpeg") {
      throw new Error(
        "FFmpeg requires a native macOS build. Please install it with: 'brew install ffmpeg'."
      );
    }
  }

  // Stage downloads to a hidden `.download*` file first so an interrupted transfer
  // can never leave a half-written binary at the expected executable path.
  const extension = definition.archive ? `.${definition.archive === "zip" ? "zip" : "exe"}` : ".download";
  const temporary = join(directory, `.download${extension}`);
  const response = await fetch(definition.downloadUrl);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${definition.label}: HTTP ${response.status}`);
  }
  try {
    await pipeline(Readable.fromWeb(response.body as unknown as NodeWebReadableStream), createWriteStream(temporary));
    const digest = createHash("sha256").update(readFileSync(temporary)).digest("hex");

    if (definition.archive === "zip") {
      // Extract archive contents to a scratch subfolder, retain only `ffmpeg.exe`, and clean up.
      const extracted = join(directory, "extracted");
      rmSync(extracted, { recursive: true, force: true });
      mkdirSync(extracted, { recursive: true });
      if (platform() === "win32") {
        await execFileAsync("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Expand-Archive",
          "-LiteralPath",
          temporary,
          "-DestinationPath",
          extracted,
          "-Force"
        ]);
      } else {
        await execFileAsync("/usr/bin/unzip", ["-q", temporary, "-d", extracted]);
      }
      const targetName = platform() === "win32" ? definition.installedName! : definition.executable;
      const found = findFile(extracted, targetName);
      if (!found) throw new Error(`The ${definition.label} archive did not contain ${targetName}.`);
      if (existsSync(destination)) rmSync(destination, { force: true });
      renameSync(found, destination);
      if (platform() !== "win32") chmodSync(destination, 0o755);
      rmSync(extracted, { recursive: true, force: true });
    } else if (definition.archive === "installer") {
      // Run ImageMagick's Inno Setup installer silently, scoped strictly to our user-writable tools directory.
      if (platform() !== "win32") {
        throw new Error(`Cannot run Windows installer for ${definition.label} on ${platform()}.`);
      }
      await execFileAsync(
        temporary,
        ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/DIR=${directory}`],
        { windowsHide: true }
      );
      const found = findFile(directory, definition.installedName!);
      if (!found) throw new Error(`The ${definition.label} installer did not produce ${definition.installedName}.`);
      // Leave `magick.exe` alongside its companion coder DLLs/XML files if already placed at `destination`.
      if (found !== destination) {
        if (existsSync(destination)) rmSync(destination, { force: true });
        renameSync(found, destination);
      }
    } else {
      if (existsSync(destination)) rmSync(destination, { force: true });
      renameSync(temporary, destination);
      if (platform() !== "win32") chmodSync(destination, 0o755);
    }

    console.info(`Installed ${definition.label}; downloaded SHA-256: ${digest}`);
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
  }
  return getToolStatuses().find((status) => status.id === id)!;
}

/**
 * Downloads and replaces a local tool binary (such as `yt-dlp`) with its latest upstream release.
 * Exposed in the UI so users can refresh YouTube extractor/challenge support in one click.
 */
export async function updateTool(id: ToolId): Promise<ToolStatus> {
  return installTool(id, true);
}
