import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_WORKTREE_FILE_BYTES } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyWorktreeFiles, pickWorktreeFiles } from "../src/workspace/worktree-files";

let root: string;
let repo: string;
let worktree: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "codefactory-wt-files-"));
  repo = join(root, "repo");
  worktree = join(root, "wt");
  mkdirSync(join(repo, "apps", "api"), { recursive: true });
  mkdirSync(join(repo, "apps", "web"), { recursive: true });
  mkdirSync(worktree, { recursive: true });
});

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await rm(root, { recursive: true, force: true });
});

describe("files copied into a new worktree", () => {
  it("picks the ignored files a pattern matches, never an ignored folder's contents", () => {
    // What git lists: ignored folders end in `/` and stand for everything in them.
    const ignored = [
      ".env.local",
      "apps/api/.env.local",
      "apps/web/.env.local",
      "apps/web/.next/",
      "node_modules/",
      "apps/api/dist/",
      "apps/api/debug.log",
      "",
    ];
    expect(pickWorktreeFiles(ignored, [".env.local"])).toEqual([
      ".env.local",
      "apps/api/.env.local",
      "apps/web/.env.local",
    ]);
    expect(pickWorktreeFiles(ignored, ["apps/*/.env.local"])).toEqual([
      "apps/api/.env.local",
      "apps/web/.env.local",
    ]);
    expect(pickWorktreeFiles(ignored, [])).toEqual([]);
  });

  it("copies them to the same place, never over a file the worktree has or one too big", async () => {
    writeFileSync(join(repo, ".env.local"), "ROOT=1");
    writeFileSync(join(repo, "apps", "api", ".env.local"), "API=1");
    writeFileSync(join(repo, "apps", "web", ".env.local"), "WEB=1");
    writeFileSync(join(repo, "big.env.local"), Buffer.alloc(MAX_WORKTREE_FILE_BYTES + 1));
    mkdirSync(join(worktree, "apps", "web"), { recursive: true });
    writeFileSync(join(worktree, "apps", "web", ".env.local"), "KEEP");

    const copied = await copyWorktreeFiles(repo, worktree, [
      ".env.local",
      "apps/api/.env.local",
      "apps/web/.env.local",
      "big.env.local",
      "missing/.env.local",
    ]);
    expect(copied).toEqual([".env.local", "apps/api/.env.local"]);
    expect(readFileSync(join(worktree, ".env.local"), "utf8")).toBe("ROOT=1");
    expect(readFileSync(join(worktree, "apps", "api", ".env.local"), "utf8")).toBe("API=1");
    expect(readFileSync(join(worktree, "apps", "web", ".env.local"), "utf8")).toBe("KEEP");
  });
});
