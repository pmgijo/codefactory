import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { isTestFile } from "./inventory";
import { CODE_EXT } from "./legacy-files";
import { codeLine, readText, walk } from "./material";

/**
 * Folders and files as Studio divides code: which files a folder path covers, how a tree splits
 * into folders of a workable size, and how files are packed into pieces, one agent call each.
 * Pieces follow the folders, so a changed file changes its own piece and leaves the others as
 * they were: their saved answers still hold.
 */

/** Characters of code in one piece, and in one part of a long file. */
export const PIECE_CHARS = 90_000;
const FILE_PART_CHARS = 24_000;
/** A longer file is generated or data: its first part is enough. */
const FILE_READ_MAX = 600_000;
const DEPTH = 24;
const NOT_READ = /\.(json|ya?ml|md|txt|xml|properties|config)$/i;

/** The files an agent reads: code, without tests, data files and documents. */
export const readable = (files: string[]) =>
  files.filter(
    (f) => CODE_EXT.has(extname(f).toLowerCase()) && !NOT_READ.test(f) && !isTestFile(f),
  );

/** Whether a folder path (`.`, `a/b`, or `a/b/*` for only the files directly in it) covers a file. */
export function covers(folder: string, file: string): boolean {
  if (folder === ".") return true;
  if (folder === "*") return !file.includes("/");
  if (folder.endsWith("/*")) {
    const dir = folder.slice(0, -1);
    return file.startsWith(dir) && !file.slice(dir.length).includes("/");
  }
  return file.startsWith(`${folder}/`);
}

export const inFolders = (folders: string[], file: string) => folders.some((f) => covers(f, file));

/** Every file under `dir` (relative to `root`), sorted by folder. */
export function filesUnder(root: string, dir = "."): string[] {
  const out: string[] = [];
  walk(join(root, dir), DEPTH, (file, entry) => {
    if (entry.isFile()) out.push(relative(root, file).split(sep).join("/"));
    return true;
  });
  return out;
}

const seen = new Map<string, string>();

/** A file's fingerprint by its content; the same size and time as before needs no second read. */
function fingerprint(abs: string): string {
  try {
    const s = statSync(abs);
    const key = `${abs}|${s.size}|${s.mtimeMs}`;
    const was = seen.get(key);
    if (was) return was;
    const now = createHash("sha1").update(readFileSync(abs)).digest("hex");
    if (seen.size > 200_000) seen.clear();
    seen.set(key, now);
    return now;
  } catch {
    return "";
  }
}

/**
 * Fingerprint files ahead, a slice at a time, so the server stays free to answer while a large
 * folder is read after a restart (when no fingerprint is remembered). The values are the same as
 * `hashOfFiles` computes, which then finds them all remembered.
 */
export async function warmFingerprints(
  root: string,
  files: string[],
  onProgress: (done: number, total: number) => void,
): Promise<void> {
  const SLICE = 200;
  for (let i = 0; i < files.length; i += SLICE) {
    for (const f of files.slice(i, i + SLICE)) fingerprint(join(root, f));
    onProgress(Math.min(i + SLICE, files.length), files.length);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** One fingerprint for a set of code files: it changes when any of them does. */
export function hashOfFiles(root: string, files: string[]): string {
  const hash = createHash("sha256").update("pieces-1\n");
  for (const f of files) hash.update(`${f}:${fingerprint(join(root, f))}\n`);
  return hash.digest("hex").slice(0, 16);
}

/** Split files into folders of at most `most` files where the tree allows it. */
export function splitFolders(files: string[], most: number): { path: string; files: string[] }[] {
  const split = (base: string, mine: string[]): { path: string; files: string[] }[] => {
    if (mine.length <= most) return [{ path: base || ".", files: mine }];
    const at = base ? base.length + 1 : 0;
    const direct: string[] = [];
    const children = new Map<string, string[]>();
    for (const f of mine) {
      const cut = f.indexOf("/", at);
      if (cut < 0) direct.push(f);
      else {
        const child = f.slice(0, cut);
        children.set(child, [...(children.get(child) ?? []), f]);
      }
    }
    if (children.size === 0) return [{ path: base || ".", files: mine }];
    return [
      ...(direct.length ? [{ path: base ? `${base}/*` : "*", files: direct }] : []),
      ...[...children].flatMap(([child, list]) => split(child, list)),
    ];
  };
  return files.length === 0 ? [] : split("", files);
}

export interface Piece {
  files: string[];
  text: string;
}

interface Part {
  path: string;
  text: string;
}

/** A file as numbered text; a long one in parts, so all of it is read. */
function partsOf(root: string, path: string): Part[] {
  const body = readText(join(root, path), FILE_READ_MAX);
  if (!body.trim()) return [];
  const out: Part[] = [];
  let lines: string[] = [];
  let size = 0;
  let from = 1;
  const all = body.split("\n");
  const close = (to: number) => {
    const whole = from === 1 && to === all.length;
    const head = whole ? path : `${path} (lines ${from} to ${to} of ${all.length})`;
    out.push({ path, text: `### ${head}\n${lines.join("\n")}\n\n` });
    lines = [];
    size = 0;
    from = to + 1;
  };
  all.forEach((l, i) => {
    const line = `${i + 1}|${codeLine(l)}`;
    if (size > 0 && size + line.length > FILE_PART_CHARS) close(i);
    lines.push(line);
    size += line.length + 1;
  });
  if (lines.length) close(all.length);
  return out;
}

/** Pack files into pieces of at most `max` characters, a folder's files together. */
export function piecesOf(root: string, files: string[], max = PIECE_CHARS): Piece[] {
  const parts = [...files].sort().flatMap((f) => partsOf(root, f));
  const size = (list: Part[]) => list.reduce((n, p) => n + p.text.length, 0);
  const pack = (list: Part[], at: number): Part[][] => {
    if (size(list) <= max || list.length <= 1) return [list];
    const groups = new Map<string, Part[]>();
    list.forEach((p, i) => {
      const cut = p.path.indexOf("/", at);
      // A file here is a group of its own, and so is each part of a long one.
      const key = cut < 0 ? `${p.path}#${i}` : p.path.slice(0, cut);
      groups.set(key, [...(groups.get(key) ?? []), p]);
    });
    const out: Part[][] = [];
    for (const [key, group] of groups) {
      const packed = group.length > 1 && size(group) > max ? pack(group, key.length + 1) : [group];
      for (const g of packed) {
        const last = out.at(-1);
        if (last && size(last) + size(g) <= max) last.push(...g);
        else out.push([...g]);
      }
    }
    return out;
  };
  if (parts.length === 0) return [];
  return pack(parts, 0).map((list) => ({
    files: [...new Set(list.map((p) => p.path))],
    text: list.map((p) => p.text).join(""),
  }));
}

/** A made-up file directly in a folder, to ask whether something covers that folder. */
export const sampleOf = (folder: string) =>
  folder === "." ? "x" : folder.endsWith("*") ? `${folder.slice(0, -1)}x` : `${folder}/x`;

/** Paths in the order a file tree lists them, top to bottom: folder by folder. */
export function byPath(a: string, b: string): number {
  const x = a.split("/");
  const y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = (x[i] ?? "").localeCompare(y[i] ?? "", "en", { numeric: true });
    if (order !== 0) return order;
  }
  return x.length - y.length;
}
