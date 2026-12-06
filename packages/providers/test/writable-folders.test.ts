import { describe, expect, it } from "vitest";
import { ClaudePolicy } from "../src/claude/permissions";

/**
 * A project's extra writable folders reach the policy as extra roots (`additionalDirectories`):
 * under Auto and Full they count as the session's own worktree, Supervised still asks, and
 * CodeFactory's home stays guarded inside them too.
 */
const ctx = (extraRoots: string[]) => ({
  cwd: "/home/me/.codefactory/wt/app/abcd1234",
  extraRoots,
  home: "/home/me",
  codefactoryHome: "/home/me/.codefactory",
});
const merge = { command: "git -C /home/me/work/app merge --ff-only feature" };
const write = { file_path: "/home/me/work/app/README.md", content: "x" };

describe("extra writable folders", () => {
  it("let Full and Auto write there without asking", () => {
    for (const level of ["full", "auto"] as const) {
      const without = new ClaudePolicy(level, ctx([]));
      expect(without.gate("Write", write).ask, `${level} without`).toBe(true);
      const withFolder = new ClaudePolicy(level, ctx(["/home/me/work/app"]));
      expect(withFolder.gate("Write", write).ask, `${level} write`).toBe(false);
      expect(withFolder.gate("Bash", merge).ask, `${level} merge`).toBe(false);
    }
  });

  it("still ask under Supervised, and outside the listed folders", () => {
    const supervised = new ClaudePolicy("supervised", ctx(["/home/me/work/app"]));
    expect(supervised.gate("Write", write).ask).toBe(true);
    const full = new ClaudePolicy("full", ctx(["/home/me/work/app"]));
    expect(full.gate("Write", { file_path: "/home/me/work/other/x.md", content: "x" }).ask).toBe(
      true,
    );
  });
});
