import { matchesGlob } from "@codefactory/contracts";

/**
 * Glob matching for protected paths (§10.1), shared with the files copied into new worktrees
 * (`matchesGlob` in the contracts): `**` matches any number of path segments, `*` anything but
 * `/`, `?` one character. Paths use forward slashes and are relative to the repo root. A pattern
 * without a slash matches the base name anywhere (`LICENSE`, `*.pem`). Matching ignores case: on
 * Windows and macOS `.CODEFACTORY/x` and `.codefactory/x` are the same file once checked out, so
 * a protected path can't be reached by changing its case.
 */
export { matchesGlob };

/** The patterns `path` matches. */
export function matchingGlobs(path: string, patterns: readonly string[]): string[] {
  return patterns.filter((p) => matchesGlob(path, p));
}
