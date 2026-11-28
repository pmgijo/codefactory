import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSmallFile } from "../src/acp/allow-lists";

/** Issue #232: allow-lists already in a worktree are read safely when a session starts. */

const worktree = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "codefactory-allow-list-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
};

describe("readSmallFile", () => {
  it("reads small regular files only", () => {
    const dir = worktree({ "a.json": "12345", "folder.toml/x": "" });
    expect(readSmallFile(join(dir, "missing.json"))).toBeUndefined();
    expect(readSmallFile(join(dir, "a.json"))).toBe("12345");
    expect(readSmallFile(join(dir, "a.json"), 4)).toBeNull();
    expect(readSmallFile(join(dir, "folder.toml"))).toBeNull();
  });

  // A committed symlink to a device reports size 0 but never ends.
  it.skipIf(process.platform === "win32")("doesn't read a symlink to /dev/zero", () => {
    const dir = worktree({ "real.json": '{ "permissions": { "allow": ["Shell(ls)"] } }' });
    symlinkSync("/dev/zero", join(dir, "cli.json"));
    expect(readSmallFile(join(dir, "cli.json"))).toBeNull();
    // A symlink to a regular file is read as the file.
    rmSync(join(dir, "cli.json"));
    symlinkSync(join(dir, "real.json"), join(dir, "cli.json"));
    expect(readSmallFile(join(dir, "cli.json"))).toContain("Shell(ls)");
  });
});
