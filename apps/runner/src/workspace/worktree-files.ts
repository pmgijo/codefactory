import { constants, existsSync } from "node:fs";
import { copyFile, lstat, mkdir } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { MAX_WORKTREE_FILE_BYTES, MAX_WORKTREE_FILES, matchesGlob } from "@codefactory/contracts";
import { git } from "../git/exec";

/**
 * Files to copy into new worktrees (§9, `Project.worktreeFiles`): the git-ignored files a project
 * needs to run, such as each app's `.env.local`, are not in a fresh checkout. When a worktree is
 * created, the ones the patterns match are copied from the project's folder, before setup.
 *
 * - Only files git ignores: git lists them (`ls-files --others --ignored`, with ignored folders
 *   such as `node_modules` as one entry, so a large monorepo is listed quickly). A tracked file is
 *   never copied, so nothing copied can end up in a commit, and nothing the branch has is replaced.
 * - Never a file the worktree already has, a link, a file over `MAX_WORKTREE_FILE_BYTES`, or more
 *   than `MAX_WORKTREE_FILES` files.
 * - A copy, not a link: an agent editing its worktree's file doesn't change the project's.
 */

/** The listed ignored files that a pattern matches, in git's order, at most `MAX_WORKTREE_FILES`. */
export function pickWorktreeFiles(
  ignored: readonly string[],
  patterns: readonly string[],
): string[] {
  if (patterns.length === 0) return [];
  return ignored
    .filter((entry) => entry !== "" && !entry.endsWith("/"))
    .filter((entry) => !entry.split("/").includes(".."))
    .filter((entry) => patterns.some((p) => matchesGlob(entry, p)))
    .slice(0, MAX_WORKTREE_FILES);
}

/** The project's git-ignored files, relative to `repo` with forward slashes; ignored folders end in `/`. */
async function ignoredFiles(repo: string): Promise<string[]> {
  const { stdout } = await git(repo, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "-z",
  ]);
  return stdout.toString("utf8").split("\0");
}

/** True when `child` is `parent` or inside it. */
function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
}

/**
 * Copy `files` (relative paths) from `from` into `to`, keeping their folders. Skips one `to`
 * already has, a link, anything but a regular file and a file over the size limit. Returns the
 * files copied.
 */
export async function copyWorktreeFiles(
  from: string,
  to: string,
  files: readonly string[],
): Promise<string[]> {
  const copied: string[] = [];
  const source = resolve(from);
  const target = resolve(to);
  for (const file of files) {
    const src = resolve(source, file);
    const dst = resolve(target, file);
    if (!inside(source, src) || !inside(target, dst) || existsSync(dst)) continue;
    try {
      const stat = await lstat(src);
      if (!stat.isFile() || stat.size > MAX_WORKTREE_FILE_BYTES) continue;
      await mkdir(dirname(dst), { recursive: true });
      // Never over a file that appeared meanwhile.
      await copyFile(src, dst, constants.COPYFILE_EXCL);
      copied.push(file);
    } catch {
      // A file that went away or can't be read: the worktree simply doesn't get it.
    }
  }
  return copied;
}

/**
 * Copy the project's git-ignored files that `patterns` match from `repo` into the new worktree
 * at `worktree`. Returns the files copied; nothing when git can't list them.
 */
export async function copyIgnoredFiles(
  repo: string,
  worktree: string,
  patterns: readonly string[],
): Promise<string[]> {
  if (patterns.length === 0) return [];
  let listed: string[];
  try {
    listed = await ignoredFiles(repo);
  } catch {
    return [];
  }
  return copyWorktreeFiles(repo, worktree, pickWorktreeFiles(listed, patterns));
}
