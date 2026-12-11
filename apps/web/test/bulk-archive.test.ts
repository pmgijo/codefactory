import type { ArchiveSessionResponse, Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  bulkArchiveSummary,
  canBulkArchive,
  IDLE_DAYS,
  matchesPick,
  runBulkArchive,
} from "../src/lib/bulk-archive";

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const session = (patch: Partial<Session> = {}): Session =>
  ({
    id: "s1",
    role: "agent",
    status: "idle",
    archivedAt: null,
    pr: null,
    updatedAt: new Date(NOW - DAY).toISOString(),
    ...patch,
  }) as Session;

const pr = (state: "open" | "merged" | "closed") => ({
  number: 1,
  url: "https://github.com/o/r/pull/1",
  state,
});

describe("bulk archive picks", () => {
  it("never picks a session that is working, waiting on you, or already archived", () => {
    for (const status of ["running", "waiting", "starting", "queued", "created"] as const) {
      expect(canBulkArchive(session({ status, pr: pr("merged") }))).toBe(false);
      expect(matchesPick(session({ status, pr: pr("merged") }), "all", NOW)).toBe(false);
    }
    expect(matchesPick(session({ archivedAt: "2026-12-01T00:00:00Z" }), "all", NOW)).toBe(false);
    expect(matchesPick(session({ role: "pm" }), "all", NOW)).toBe(false);
    expect(matchesPick(session(), "all", NOW)).toBe(true);
  });

  it("finished: a merged or closed PR, or a session that ended", () => {
    expect(matchesPick(session({ pr: pr("merged") }), "finished", NOW)).toBe(true);
    expect(matchesPick(session({ pr: pr("closed") }), "finished", NOW)).toBe(true);
    expect(matchesPick(session({ pr: pr("open") }), "finished", NOW)).toBe(false);
    for (const status of ["completed", "stopped", "failed"] as const) {
      expect(matchesPick(session({ status }), "finished", NOW)).toBe(true);
    }
    expect(matchesPick(session({ status: "idle" }), "finished", NOW)).toBe(false);
  });

  it("idle: no activity for the idle days", () => {
    const at = (days: number) => new Date(NOW - days * DAY).toISOString();
    expect(matchesPick(session({ updatedAt: at(IDLE_DAYS) }), "idle", NOW)).toBe(true);
    expect(matchesPick(session({ updatedAt: at(IDLE_DAYS - 1) }), "idle", NOW)).toBe(false);
  });
});

describe("runBulkArchive", () => {
  const response = (status: ArchiveSessionResponse["worktree"]["status"]) =>
    ({ session: session(), worktree: { status, message: null } }) as ArchiveSessionResponse;

  it("sorts outcomes, keeps going after errors and reports progress", async () => {
    const outcomes: Record<string, () => Promise<ArchiveSessionResponse>> = {
      a: async () => response("removed"),
      b: async () => response("kept_changes"),
      c: async () => {
        throw new Error("runner gone");
      },
      d: async () => response("none"),
      e: async () => response("failed"),
    };
    const progress: number[] = [];
    const result = await runBulkArchive(
      Object.keys(outcomes),
      (id) => (outcomes[id] ?? (async () => response("none")))(),
      {
        onProgress: (done) => progress.push(done),
      },
    );
    expect(result.archived.sort()).toEqual(["a", "d"]);
    expect(result.keptWorktree.sort()).toEqual(["b", "e"]);
    expect(result.failed).toEqual([{ id: "c", message: "runner gone" }]);
    expect(progress).toEqual([1, 2, 3, 4, 5]);
    expect(bulkArchiveSummary(result)).toBe(
      "Archived 4 sessions; 2 kept their worktree (uncommitted changes or in use); 1 couldn't be archived",
    );
  });

  it("runs at most `concurrency` archives at once", async () => {
    let running = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const archive = () => {
      running++;
      peak = Math.max(peak, running);
      return new Promise<ArchiveSessionResponse>((resolve) => {
        releases.push(() => {
          running--;
          resolve(response("removed"));
        });
      });
    };
    const done = runBulkArchive(["a", "b", "c", "d", "e"], archive, { concurrency: 2 });
    // Release each archive as it starts, one at a time, until all five have run.
    for (let released = 0; released < 5; released++) {
      while (releases.length === 0) await Promise.resolve();
      releases.shift()?.();
      await Promise.resolve();
    }
    const result = await done;
    expect(peak).toBe(2);
    expect(result.archived).toHaveLength(5);
  });
});
