import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import type { StudioSource } from "@codefactory/contracts";
import { badRequest } from "../errors";

/**
 * What a scan reads: the project's sources (files, folders, notes) as text, and an outline of
 * the code (paths and the README). Everything stays inside the project's folder, and every read
 * is capped so a large monorepo still fits one request to the model.
 */

/** Text files a source may be, by extension. */
const TEXT_EXT = new Set([
  ".md",
  ".mdx",
  ".txt",
  ".rst",
  ".adoc",
  ".csv",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".html",
  ".xml",
]);
/** Folders an outline and a folder source never enter. */
export const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  "target",
  "bin",
  "obj",
  "vendor",
  ".venv",
  "__pycache__",
  ".codefactory-dev",
  ".codefactory-tmp",
]);

export const SOURCE_FILE_MAX = 40_000;
const FOLDER_FILES_MAX = 25;
const FOLDER_TOTAL_MAX = 120_000;
const OUTLINE_PATHS_MAX = 900;
const OUTLINE_DEPTH = 4;
const README_MAX = 6_000;

/**
 * The absolute path of `rel` inside the project folder, following links; throws 400
 * `studio_source_outside` when it leaves the folder and `studio_source_missing` when it isn't
 * there.
 */
export function insideProject(root: string, rel: string): string {
  const base = realpathSync(root);
  const target = resolve(base, rel);
  if (!existsSync(target)) {
    throw badRequest(`Nothing at ${rel} in the project folder`, "studio_source_missing");
  }
  const real = realpathSync(target);
  if (real !== base && !real.startsWith(base + sep)) {
    throw badRequest(`${rel} is outside the project folder`, "studio_source_outside");
  }
  return real;
}

/** Check a new file or folder source: it's inside the project and of the right kind. */
export function checkSourcePath(root: string, kind: "file" | "folder", rel: string): string {
  const abs = insideProject(root, rel);
  const stat = statSync(abs);
  if (kind === "file" && !stat.isFile()) {
    throw badRequest(`${rel} is not a file`, "studio_source_kind");
  }
  if (kind === "folder" && !stat.isDirectory()) {
    throw badRequest(`${rel} is not a folder`, "studio_source_kind");
  }
  if (kind === "file" && !TEXT_EXT.has(extname(abs).toLowerCase())) {
    throw badRequest(
      `${rel} isn't a text file a scan can read (Markdown, text, CSV, JSON, YAML, HTML)`,
      "studio_source_kind",
    );
  }
  return relative(realpathSync(root), abs) || ".";
}

/** Files a read found gone or unreadable, with when; the run that asked collects its own. */
const missing = new Map<string, number>();

/** The files under `root` found missing since `since` (ms), forgotten once taken. */
export function takeMissing(root: string, since: number): string[] {
  const out: string[] = [];
  for (const [abs, at] of missing)
    if (at >= since && abs.startsWith(root)) {
      out.push(abs);
      missing.delete(abs);
    }
  return out.sort();
}

/**
 * A file's text, cut at `max`; empty for a binary file, and for one that is gone or can't be
 * opened (moved or deleted since it was listed), which is noted for the run that asked.
 */
export function readText(abs: string, max: number): string {
  let buf: Buffer;
  try {
    buf = readFileSync(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code || !["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EISDIR", "EBUSY"].includes(code))
      throw error;
    if (missing.size > 10_000) missing.clear();
    missing.set(abs, Date.now());
    return "";
  }
  // A NUL byte in the start means binary: skip it.
  if (buf.subarray(0, 4_096).includes(0)) return "";
  const text = buf.toString("utf8");
  return text.length > max ? `${text.slice(0, max)}\n[… cut at ${max} characters]` : text;
}

export function walk(
  dir: string,
  depth: number,
  visit: (abs: string, entry: Dirent) => boolean,
): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (e.name.startsWith(".") && e.name !== ".github") continue;
    const abs = join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (!visit(abs, e)) return;
      if (depth > 0) walk(abs, depth - 1, visit);
    } else if (e.isFile()) {
      if (!visit(abs, e)) return;
    }
  }
}

/** One source as text for the prompt; empty when it can't be read any more. */
export function sourceText(root: string, source: StudioSource): string {
  if (source.kind === "note") return source.text;
  try {
    const abs = insideProject(root, source.path);
    if (source.kind === "file") return readText(abs, SOURCE_FILE_MAX);
    const parts: string[] = [];
    let total = 0;
    walk(abs, 6, (file, entry) => {
      if (!entry.isFile() || !TEXT_EXT.has(extname(file).toLowerCase())) return true;
      const text = readText(file, SOURCE_FILE_MAX);
      if (!text) return true;
      parts.push(`--- ${relative(abs, file)}\n${text}`);
      total += text.length;
      return parts.length < FOLDER_FILES_MAX && total < FOLDER_TOTAL_MAX;
    });
    return parts.join("\n\n");
  } catch {
    return "";
  }
}

/** The code's outline: its folders and files a few levels deep, and the README's start. */
export function codeOutline(root: string): { paths: string[]; readme: string; truncated: boolean } {
  const base = realpathSync(root);
  const paths: string[] = [];
  let truncated = false;
  walk(base, OUTLINE_DEPTH, (abs, entry) => {
    if (paths.length >= OUTLINE_PATHS_MAX) {
      truncated = true;
      return false;
    }
    paths.push(`${relative(base, abs)}${entry.isDirectory() ? "/" : ""}`);
    return true;
  });
  const readmeName = ["README.md", "readme.md", "README.MD", "README"].find((n) =>
    existsSync(join(base, n)),
  );
  const readme = readmeName ? readText(join(base, readmeName), README_MAX) : "";
  return { paths, readme, truncated };
}

/** The longest line an agent is shown whole; generated or minified ones run longer. */
const LINE_CHARS = 1_000;

/**
 * A line of code as an agent reads it. One too long is cut with a note saying so: a silent cut
 * reads as broken code ("the tag is never closed").
 */
export function codeLine(line: string): string {
  if (line.length <= LINE_CHARS) return line;
  return `${line.slice(0, LINE_CHARS)} [line cut here: ${line.length - LINE_CHARS} more characters, not an error in the code]`;
}
