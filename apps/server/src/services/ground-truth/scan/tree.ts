import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ScanRef } from "@codefactory/contracts";
import type { Exec } from "../../exec";
import { enters, isWorkflow, MAX_DEPTH, MAX_LEVEL_ENTRIES, TEST_DIRS, wanted } from "./names";

/** One entry of a folder: a file or a folder, with what identifies its content. */
export interface TreeEntry {
  /** Relative to the root, `/`-separated. */
  path: string;
  name: string;
  dir: boolean;
  /** Bytes, for files; null when unknown. */
  size: number | null;
  /** The blob id (git) or size and modification time (folder): what the fingerprint hashes. */
  id: string;
}

/** Something the scan can list and read: a commit's tree, or a folder on disk. */
export interface TreeSource {
  ref: ScanRef;
  /** The entries of these folders (`""` is the root), one level each. */
  list(dirs: string[]): Promise<TreeEntry[]>;
  /** A file's text, or null when it is larger than `maxBytes` or can't be read. */
  read(entry: TreeEntry, maxBytes: number): Promise<string | null>;
}

export interface Listing {
  /** The files the scan wants, sorted by path. */
  files: TreeEntry[];
  /** Folders named like test folders, sorted. */
  testDirs: string[];
  limits: string[];
}

/**
 * List the folders level by level down to `MAX_DEPTH`, skipping dependencies, build output and
 * dot-folders, and keep the files the scan wants. One call per level, so the cost follows the
 * number of folders near the root, never the size of the tree.
 */
export async function listWanted(source: TreeSource): Promise<Listing> {
  const files: TreeEntry[] = [];
  const testDirs: string[] = [];
  const limits: string[] = [];
  let dirs = [""];
  let deeper = false;
  for (let depth = 0; depth <= MAX_DEPTH && dirs.length > 0; depth++) {
    const entries = await source.list(dirs);
    const next: string[] = [];
    for (const e of entries) {
      if (e.dir) {
        if (TEST_DIRS.has(e.name)) testDirs.push(e.path);
        if (!enters(e.name)) continue;
        if (depth < MAX_DEPTH) next.push(e.path);
        else deeper = true;
      } else if (wanted(e.name) || isWorkflow(e.path)) {
        files.push(e);
      }
    }
    if (entries.length > MAX_LEVEL_ENTRIES) {
      limits.push(
        `Folder level ${depth + 1} has ${entries.length} entries: the scan didn't go deeper`,
      );
      break;
    }
    dirs = next;
  }
  if (deeper) {
    limits.push(`Manifests more than ${MAX_DEPTH + 1} folders deep aren't read`);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  testDirs.sort();
  return { files, testDirs, limits };
}

/** A hash of what was listed: the same files with the same content give the same value. */
export function fingerprintOf(files: readonly TreeEntry[]): string {
  const h = createHash("sha256");
  for (const f of files) h.update(`${f.path}\0${f.id}\n`);
  return h.digest("hex").slice(0, 32);
}

const LS_TREE_CHUNK = 200;

/**
 * A commit's tree, read from git objects: what is checked out, uncommitted or ignored makes no
 * difference. `git ls-tree -l` gives each blob's id and size, so nothing is read to list.
 */
export function gitTreeSource(opts: {
  exec: Exec;
  root: string;
  ref: Extract<ScanRef, { kind: "commit" }>;
}): TreeSource {
  const git = (args: string[], maxOutput: number) =>
    opts.exec("git", ["-C", opts.root, ...args], { timeoutMs: 60_000, maxOutput });
  return {
    ref: opts.ref,
    async list(dirs) {
      const out: TreeEntry[] = [];
      for (let i = 0; i < dirs.length; i += LS_TREE_CHUNK) {
        const chunk = dirs.slice(i, i + LS_TREE_CHUNK);
        const paths = chunk.filter((d) => d !== "").map((d) => `${d}/`);
        if (paths.length === 0 && !chunk.includes("")) continue;
        const args = ["ls-tree", "-l", "-z", "--full-tree", opts.ref.sha];
        const result = await git(chunk.includes("") ? args : [...args, "--", ...paths], 64 << 20);
        if (result.code !== 0) throw new Error(`git ls-tree failed: ${result.stderr.trim()}`);
        out.push(...parseLsTree(result.stdout));
      }
      return out;
    },
    async read(entry, maxBytes) {
      if (entry.size !== null && entry.size > maxBytes) return null;
      const result = await git(["cat-file", "blob", entry.id], maxBytes + 1);
      return result.code === 0 ? result.stdout : null;
    },
  };
}

/** `git ls-tree -l -z` output: `<mode> <type> <id> <size>\t<path>`, NUL-separated. */
export function parseLsTree(stdout: string): TreeEntry[] {
  const out: TreeEntry[] = [];
  for (const record of stdout.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const [, type, id, size] = record.slice(0, tab).trim().split(/\s+/);
    const path = record.slice(tab + 1);
    if (!id || (type !== "blob" && type !== "tree")) continue;
    out.push({
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      dir: type === "tree",
      size: type === "blob" && size && /^\d+$/.test(size) ? Number(size) : null,
      id,
    });
  }
  return out;
}

/** A folder on disk, for a project that isn't a git repository. Symlinks aren't followed. */
export function folderTreeSource(root: string): TreeSource {
  return {
    ref: { kind: "folder" },
    async list(dirs) {
      const out: TreeEntry[] = [];
      for (const dir of dirs) {
        let names: import("node:fs").Dirent[];
        try {
          names = readdirSync(join(root, dir), { withFileTypes: true });
        } catch {
          continue;
        }
        names.sort((a, b) => a.name.localeCompare(b.name));
        for (const d of names) {
          const path = dir ? `${dir}/${d.name}` : d.name;
          if (d.isDirectory()) {
            out.push({ path, name: d.name, dir: true, size: null, id: "" });
          } else if (d.isFile() && (wanted(d.name) || isWorkflow(path))) {
            try {
              const st = statSync(join(root, path));
              out.push({
                path,
                name: d.name,
                dir: false,
                size: st.size,
                id: `${st.size}:${Math.trunc(st.mtimeMs)}`,
              });
            } catch {
              // Gone since it was listed.
            }
          }
        }
      }
      return out;
    },
    async read(entry, maxBytes) {
      if (entry.size !== null && entry.size > maxBytes) return null;
      try {
        return readFileSync(join(root, entry.path), "utf8");
      } catch {
        return null;
      }
    },
  };
}
