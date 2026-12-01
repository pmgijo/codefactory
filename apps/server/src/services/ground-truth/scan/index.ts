import type { ProjectFacts, ScanRef } from "@codefactory/contracts";
import type { Exec } from "../../exec";
import { scanTree } from "./facts";
import { folderTreeSource, gitTreeSource } from "./tree";

export { scanTree } from "./facts";

/**
 * Which commit the scan reads: the default branch as the remote has it, else the local branch,
 * else `HEAD`. Null when the folder isn't a git repository or has no commit yet.
 */
export async function scanRef(
  exec: Exec,
  path: string,
  defaultBranch: string | null,
): Promise<{ root: string; ref: Extract<ScanRef, { kind: "commit" }> } | null> {
  const git = (args: string[]) => exec("git", ["-C", path, ...args], { timeoutMs: 15_000 });
  const top = await git(["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return null;
  const root = top.stdout.trim();
  const candidates = defaultBranch
    ? [`refs/remotes/origin/${defaultBranch}`, `refs/heads/${defaultBranch}`, "HEAD"]
    : ["HEAD"];
  for (const candidate of candidates) {
    const r = await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
    const sha = r.stdout.trim();
    if (r.code === 0 && /^[0-9a-f]{7,}$/.test(sha)) {
      const branch = candidate === "HEAD" || !defaultBranch ? "HEAD" : defaultBranch;
      return { root, ref: { kind: "commit", branch, sha } };
    }
  }
  return null;
}

/**
 * Scan a project (§12.8): its default branch's commit when it is a git repository, else its
 * folder. Reads manifests and configs only, never a source file, and runs no model.
 */
export async function scanProject(opts: {
  exec: Exec;
  path: string;
  defaultBranch: string | null;
}): Promise<{ facts: ProjectFacts; fingerprint: string }> {
  const at = await scanRef(opts.exec, opts.path, opts.defaultBranch);
  const source = at
    ? gitTreeSource({ exec: opts.exec, root: at.root, ref: at.ref })
    : folderTreeSource(opts.path);
  return scanTree(source);
}
