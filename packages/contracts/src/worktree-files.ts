import { z } from "zod";

/**
 * Files to copy into new worktrees (§9): the local, git-ignored files a project needs to run
 * (`.env.local` in each app of a monorepo) are not in a fresh checkout, so the runner copies the
 * ones these patterns match from the project's folder into each new worktree, before setup.
 * Only files git ignores are copied, never one a worktree already has.
 */

/** What a project copies when it set nothing (`Project.worktreeFiles` absent). */
export const DEFAULT_WORKTREE_FILES: readonly string[] = [".env", ".env.local", ".env.*.local"];

/** Most patterns a project may list. */
export const MAX_WORKTREE_FILE_PATTERNS = 50;
/** Most files copied into one worktree. */
export const MAX_WORKTREE_FILES = 200;
/** Largest file copied (1 MiB): local config, not data. */
export const MAX_WORKTREE_FILE_BYTES = 1024 * 1024;

/**
 * One pattern, relative to the repository root: `**` matches any number of folders, `*` anything
 * but `/`, `?` one character, and a pattern without a slash matches the file name in any folder
 * (`.env.local` matches `apps/api/.env.local`). Never absolute and never `..`, so nothing outside
 * the project is copied.
 */
export const WorktreeFilePattern = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((p) => !/^([\\/]|[A-Za-z]:)/.test(p), "Use a path relative to the repository")
  .refine((p) => !p.split(/[\\/]/).includes(".."), "Patterns can't leave the repository");

export const WorktreeFilePatterns = z.array(WorktreeFilePattern).max(MAX_WORKTREE_FILE_PATTERNS);

/** The patterns a project copies: its own, else the default. */
export function worktreeFilePatterns(project: { worktreeFiles?: readonly string[] }): string[] {
  return [...(project.worktreeFiles ?? DEFAULT_WORKTREE_FILES)];
}

const cache = new Map<string, RegExp>();

function toRegExp(pattern: string): RegExp {
  const cached = cache.get(pattern);
  if (cached) return cached;
  let p = pattern.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p.includes("/")) p = `**/${p}`;
  if (p.endsWith("/")) p = `${p}**`;
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p.charAt(i);
    if (c === "*" && p.charAt(i + 1) === "*") {
      // `**/` = zero or more folders; a trailing `**` = everything below.
      if (p.charAt(i + 2) === "/") {
        out += "(?:[^/]+/)*";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const re = new RegExp(`^${out}$`, "i");
  cache.set(pattern, re);
  return re;
}

/**
 * True when `path` (relative to the repository root) matches `pattern`: the glob rules above,
 * ignoring case, since on Windows and macOS `.ENV.local` and `.env.local` are the same file.
 */
export function matchesGlob(path: string, pattern: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
  return toRegExp(pattern).test(normalized);
}
