import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ArchiveSessionResponse,
  DiskCleanupResult,
  DiskStatus,
  defaultSettings,
  type Session,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { DiskService } from "../src/services/disk/disk-service";
import { finishedReason, isLow } from "../src/services/disk/finished-worktrees";
import { sampleSession } from "./helpers";

const NOW = new Date("2026-06-15T10:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const GB = 1024 ** 3;
const home = mkdtempSync(join(tmpdir(), "cf-disk-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

function session(over: Partial<Session>): Session {
  return {
    ...sampleSession,
    projectId: "p1",
    status: "idle",
    worktreePath: home,
    worktreeRemovedAt: null,
    archivedAt: null,
    pr: null,
    updatedAt: daysAgo(1),
    ...over,
  } as Session;
}
const pr = (state: "open" | "draft" | "closed" | "merged") => ({
  number: 7,
  url: "https://github.com/o/r/pull/7",
  state,
});

describe("finishedReason", () => {
  it("counts merged and closed pull requests, and long idle work without one", () => {
    expect(finishedReason(session({ pr: pr("merged") }), NOW, 7)).toBe("pr_merged");
    expect(finishedReason(session({ pr: pr("closed") }), NOW, 7)).toBe("pr_closed");
    expect(finishedReason(session({ updatedAt: daysAgo(8) }), NOW, 7)).toBe("idle");
    expect(finishedReason(session({ updatedAt: daysAgo(2) }), NOW, 7)).toBeNull();
  });

  it("never counts work in use, with an open pull request, or already cleaned up", () => {
    const old = daysAgo(30);
    expect(finishedReason(session({ status: "running", pr: pr("merged") }), NOW, 7)).toBeNull();
    expect(finishedReason(session({ status: "waiting", updatedAt: old }), NOW, 7)).toBeNull();
    expect(finishedReason(session({ pr: pr("open"), updatedAt: old }), NOW, 7)).toBeNull();
    expect(finishedReason(session({ pr: pr("draft"), updatedAt: old }), NOW, 7)).toBeNull();
    expect(
      finishedReason(session({ worktreeRemovedAt: old, pr: pr("merged") }), NOW, 7),
    ).toBeNull();
    expect(finishedReason(session({ archivedAt: old, pr: pr("merged") }), NOW, 7)).toBeNull();
    expect(finishedReason(session({ worktreePath: null, pr: pr("merged") }), NOW, 7)).toBeNull();
    expect(finishedReason(session({ role: "pm", pr: pr("merged") }), NOW, 7)).toBeNull();
  });
});

describe("isLow", () => {
  it("is low under either threshold, and 0 turns one off", () => {
    expect(isLow(10 * GB, 1000 * GB, 20, 0)).toBe(true);
    expect(isLow(50 * GB, 1000 * GB, 20, 10)).toBe(true);
    expect(isLow(150 * GB, 1000 * GB, 20, 10)).toBe(false);
    expect(isLow(10 * GB, 1000 * GB, 0, 0)).toBe(false);
  });
});

describe("DiskService", () => {
  function service(
    sessions: Session[],
    outcomes: Record<string, ArchiveSessionResponse["worktree"]>,
  ) {
    const archived: string[] = [];
    const disk = new DiskService({
      worktreesDir: join(home, "wt"),
      home,
      sessions: () => sessions,
      settings: () => defaultSettings().worktrees,
      archive: async (id) => {
        archived.push(id);
        const worktree = outcomes[id];
        if (!worktree) throw new Error("boom");
        return { session: sessions.find((s) => s.id === id), worktree } as ArchiveSessionResponse;
      },
      measure: async () => 2 * GB,
      now: () => NOW,
    });
    return { disk, archived };
  }

  it("lists the finished worktrees and measures them", async () => {
    const { disk } = service(
      [
        session({ id: "a", pr: pr("merged") }),
        session({ id: "b", pr: pr("open"), updatedAt: daysAgo(30) }),
      ],
      {},
    );
    const first = DiskStatus.parse(disk.status());
    expect(first.candidates.map((c) => c.sessionId)).toEqual(["a"]);
    expect(first.freeBytes).toBeGreaterThan(0);
    await Promise.resolve();
    await new Promise((r) => setImmediate(r));
    const second = disk.status();
    expect(second.candidates[0]?.sizeBytes).toBe(2 * GB);
    expect(second.candidatesBytes).toBe(2 * GB);
  });

  it("removes what it can and says why the rest was kept", async () => {
    const sessions = [
      session({ id: "a", pr: pr("merged") }),
      session({ id: "b", pr: pr("closed") }),
      session({ id: "c", pr: pr("merged") }),
      session({ id: "d", pr: pr("open") }),
    ];
    const { disk, archived } = service(sessions, {
      a: { status: "removed", message: null },
      b: { status: "kept_changes", message: null },
    } as never);
    const result = DiskCleanupResult.parse(await disk.cleanup(["a", "b", "c", "d", "missing"]));
    expect(result.removed.map((r) => r.sessionId)).toEqual(["a"]);
    expect(result.kept.map((k) => k.sessionId)).toEqual(["b", "c", "d", "missing"]);
    expect(result.kept[0]?.reason).toMatch(/uncommitted/);
    // Work that isn't finished is never archived.
    expect(archived).toEqual(["a", "b", "c"]);
  });
});
