import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { restoredUsage } from "../src/claude/restored-usage";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function configFile(projects: Record<string, unknown>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cf-claude-config-"));
  dirs.push(dir);
  const file = path.join(dir, ".claude.json");
  writeFileSync(file, JSON.stringify({ projects }));
  return file;
}

const cwd = path.resolve("/work/repo");
const saved = {
  lastSessionId: "claude-1",
  lastCost: 6.1,
  lastModelUsage: {
    sonnet: {
      inputTokens: 2260,
      outputTokens: 39156,
      cacheReadInputTokens: 7714794,
      cacheCreationInputTokens: 1987759,
    },
    haiku: { inputTokens: 40, outputTokens: 10 },
  },
};

describe("restoredUsage", () => {
  it("reads the totals Claude Code saved for the session it resumes in that folder", () => {
    const key = cwd.replaceAll("\\", "/");
    const file = configFile({ [key]: saved });
    expect(restoredUsage({ configFile: file, cwd, sessionId: "claude-1" })).toEqual({
      inputTokens: 2300,
      outputTokens: 39166,
      cachedInputTokens: 7714794,
      cacheWriteTokens: 1987759,
      costUsd: 6.1,
    });
  });

  it("is undefined when the folder's last session is another one, or nothing was saved", () => {
    const key = cwd.replaceAll("\\", "/");
    const file = configFile({ [key]: saved });
    expect(restoredUsage({ configFile: file, cwd, sessionId: "claude-2" })).toBeUndefined();
    expect(
      restoredUsage({ configFile: file, cwd: path.resolve("/work/other"), sessionId: "claude-1" }),
    ).toBeUndefined();
    expect(
      restoredUsage({ configFile: path.join(os.tmpdir(), "missing-cf.json"), cwd, sessionId: "x" }),
    ).toBeUndefined();
  });
});
