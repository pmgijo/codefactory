import { z } from "zod";

/**
 * Extra folders a project's agent sessions may write to (§11.2): Auto and Full treat them like
 * the session's own worktree, so commands and edits there don't ask (the project's own checkout,
 * to merge a branch into it, say). Supervised still asks for everything, read-only levels still
 * refuse writes, and CodeFactory's own data folder, secrets files and agent logins still ask at
 * every level wherever they are. Empty by default. Kept by CodeFactory, not in the repository, so
 * a merged change can't widen what agents may touch.
 */

/** Most folders a project may list. */
export const MAX_WRITABLE_FOLDERS = 20;

/** An absolute folder path, POSIX (`/…`) or Windows (`C:\…`, `\\server\share\…`). */
export const WritableFolder = z
  .string()
  .trim()
  .min(2)
  .max(1000)
  .refine((p) => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(p), "Use an absolute folder path")
  .refine((p) => !p.split(/[\\/]/).includes(".."), "Use a path without ..")
  .refine((p) => !/^(\/+|[A-Za-z]:[\\/]*)$/.test(p), "A whole drive can't be writable");

export const WritableFolders = z.array(WritableFolder).max(MAX_WRITABLE_FOLDERS);
export type WritableFolders = z.infer<typeof WritableFolders>;
