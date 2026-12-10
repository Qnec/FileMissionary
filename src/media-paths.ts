/**
 * @fileoverview Pure cross-platform file path helpers shared by the React renderer
 * and Vitest unit tests.
 *
 * Because the renderer executes in a browser-like sandbox without `node:path`, these
 * functions normalize both Windows (`\`) and POSIX (`/`) directory separators deterministically.
 */

/**
 * Extracts the trailing file name (including extension) from a Windows or POSIX file path.
 * @param path Source file path.
 * @returns Basename of the file, or `"output"` if `path` is empty.
 */
export function fileName(path: string): string {
  // Splitting on `[\\/]` handles mixed or platform-native separators identically.
  return path.split(/[\\/]/).pop() || "output";
}

/**
 * Replaces only the final file extension on `path` while preserving its parent directory
 * and any intermediate dots in the stem (e.g., `clip.source.mp4` -> `clip.source.mp3`).
 *
 * @param path Original input file path.
 * @param extension Target file extension without a leading dot (e.g., `"png"` or `"mp4"`).
 */
export function replaceExtension(path: string, extension: string): string {
  const name = fileName(path).replace(/\.[^.]+$/, "");
  const directory = path.slice(0, Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1);
  return `${directory}${name}.${extension}`;
}

/**
 * Joins an output storage directory and a file basename using the directory's native
 * path separator (`\` on Windows paths, `/` on macOS/POSIX paths) without duplicating trailing slashes.
 *
 * @param directory User-selected output folder path.
 * @param file Target output filename.
 */
export function joinStoragePath(directory: string, file: string): string {
  if (!directory) return file;
  const separator = directory.includes("\\") && !directory.includes("/") ? "\\" : "/";
  const trimmed = directory.replace(/[\\/]+$/, "");
  return `${trimmed}${separator}${file}`;
}
