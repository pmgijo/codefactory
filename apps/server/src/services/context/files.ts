import {
  type Dirent,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import {
  CONTEXT_DIR,
  CONTEXT_FILE_MAX_BYTES,
  CONTEXT_MAX_DOCS,
  type ContextDoc,
  type ContextDocStats,
  type ContextFileError,
  ContextSlug,
  contextDirOf,
  estimateTokens,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { parseContextMarkdown, summaryOf } from "./markdown";

/**
 * Reading a project's context folder (§12.7): every `*.md` at most two folders deep, in slug
 * order. A file that isn't a usable document (invalid front matter, a name outside `ContextSlug`,
 * too large, too deep) becomes an error with its path and is left out, never a thrown error.
 * Links inside the folder are not followed, so a document never comes from outside it.
 */

/** A folder nested deeper than a slug allows is reported once and not read. */
const MAX_FOLDERS = 2;

export const NO_STATS: ContextDocStats = {
  timesInjected: 0,
  timesPulled: 0,
  lastInjectedAt: null,
  lastPulledAt: null,
};

/**
 * A project's context folder. `folder` is the library (`CONTEXT_DIR`) unless the drafts folder
 * is meant (`CONTEXT_DRAFTS_DIR`); every function here takes it the same way.
 */
export function contextDir(projectPath: string, folder: string = CONTEXT_DIR): string {
  return join(projectPath, ...folder.split("/"));
}

/** A document's file. `slug` must be a parsed `ContextSlug`. */
export function contextFile(projectPath: string, slug: string, folder?: string): string {
  return join(contextDir(projectPath, folder), ...`${slug}.md`.split("/"));
}

/**
 * Refuse a document path that leaves the context folder through a link (a linked subfolder or a
 * linked file). The context folder itself may be a link, e.g. to a checkout projects share.
 */
export function assertInsideContext(projectPath: string, file: string, folder?: string): void {
  const root = contextDir(projectPath, folder);
  if (!existsSync(root)) return;
  let probe = dirname(file);
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  const rel = relative(realpathSync.native(root), realpathSync.native(probe));
  const linked = lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  if (rel.startsWith("..") || isAbsolute(rel) || linked) {
    throw new Error("The document is a link, or sits behind one, that leaves the context folder");
  }
}

/**
 * Remove a document's file, and the folders it leaves empty, up to but never including the
 * context folder itself. The caller has checked the path with `assertInsideContext`.
 */
export function removeContextFile(projectPath: string, file: string, folder?: string): void {
  rmSync(file, { force: true });
  const root = contextDir(projectPath, folder);
  for (let dir = dirname(file); dir !== root && dir.startsWith(root); dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      return; // Not empty (or already gone): its parents stay too.
    }
  }
}

/** One document read from disk, with its file's text. */
export interface LoadedContextDoc {
  doc: ContextDoc;
  contents: string;
  body: string;
}

/** Read and parse one file as the document `slug`. Throws with a readable message. */
export function loadContextDoc(
  projectPath: string,
  slug: string,
  stats: ContextDocStats = NO_STATS,
  folder?: string,
): LoadedContextDoc {
  const file = contextFile(projectPath, slug, folder);
  assertInsideContext(projectPath, file, folder);
  const stat = lstatSync(file);
  if (!stat.isFile()) throw new Error("Not a regular file");
  if (stat.size > CONTEXT_FILE_MAX_BYTES) {
    throw new Error(`Larger than ${CONTEXT_FILE_MAX_BYTES / 1000} KB: split it into documents`);
  }
  const contents = readFileSync(file, "utf8");
  const { meta, body } = parseContextMarkdown(contents);
  const summary = summaryOf(meta, body);
  return {
    contents,
    body,
    doc: {
      slug,
      dir: contextDirOf(slug),
      meta,
      summary,
      summaryTokens: estimateTokens(summary),
      bodyTokens: estimateTokens(body),
      modifiedAt: stat.mtime.toISOString(),
      stats,
    },
  };
}

/** Relative paths (`/`-separated) of the `.md` files under `dir`, sorted, with what was skipped. */
function markdownFiles(dir: string): { files: string[]; errors: ContextFileError[] } {
  const files: string[] = [];
  const errors: ContextFileError[] = [];
  const walk = (folder: string, rel: string, depth: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      errors.push({ path: rel || ".", message: errorMessage(error) });
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".")) continue;
        if (depth >= MAX_FOLDERS) {
          errors.push({
            path,
            message: `Nested deeper than ${MAX_FOLDERS} folders: move its documents up`,
          });
          continue;
        }
        walk(join(folder, entry.name), path, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        files.push(path);
      }
    }
  };
  walk(dir, "", 0);
  return { files, errors };
}

/** Whether the folder holds any `.md` file, without reading one (for listing tools cheaply). */
export function hasContextFiles(projectPath: string): boolean {
  const dir = contextDir(projectPath);
  return existsSync(dir) && markdownFiles(dir).files.length > 0;
}

/** Every usable document of a project, in slug order, and the files that aren't one. */
export function readContextDir(
  projectPath: string,
  statsOf: (slug: string) => ContextDocStats = () => NO_STATS,
  folder?: string,
): { docs: ContextDoc[]; errors: ContextFileError[] } {
  const dir = contextDir(projectPath, folder);
  if (!existsSync(dir)) return { docs: [], errors: [] };
  const { files, errors } = markdownFiles(dir);
  const docs: ContextDoc[] = [];
  for (const path of files) {
    if (docs.length >= CONTEXT_MAX_DOCS) {
      errors.push({
        path,
        message: `Not read: a library holds at most ${CONTEXT_MAX_DOCS.toLocaleString("en-US")} documents`,
      });
      break;
    }
    const slug = ContextSlug.safeParse(path.slice(0, -".md".length));
    if (!slug.success) {
      errors.push({
        path,
        message: "Rename it: lowercase letters, digits and dashes only (my-policy.md)",
      });
      continue;
    }
    try {
      docs.push(loadContextDoc(projectPath, slug.data, statsOf(slug.data), folder).doc);
    } catch (error) {
      errors.push({ path, message: errorMessage(error) });
    }
  }
  docs.sort((a, b) => a.slug.localeCompare(b.slug));
  return { docs, errors };
}
