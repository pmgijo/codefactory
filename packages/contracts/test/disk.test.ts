import { describe, expect, it } from "vitest";
import { DiskCleanupRequest, DiskCleanupResult, DiskStatus } from "../src";

describe("disk contracts", () => {
  it("round-trips a status, a request and a result", () => {
    const status = {
      path: "/home/me/.codefactory/wt",
      freeBytes: 12e9,
      totalBytes: 500e9,
      low: true,
      thresholds: { minFreeBytes: 20 * 1024 ** 3, minFreePercent: 10 },
      candidates: [
        {
          sessionId: "s1",
          projectId: "p1",
          title: "Add dark mode",
          reason: "pr_merged",
          prNumber: 42,
          idleDays: 3,
          sizeBytes: null,
        },
      ],
      candidatesBytes: 0,
      measuring: true,
      checkedAt: "2026-06-15T10:00:00.000Z",
    };
    expect(DiskStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
    const result = { removed: [{ sessionId: "s1", freedBytes: 2e9 }], kept: [], freedBytes: 2e9 };
    expect(DiskCleanupResult.parse(result)).toEqual(result);
  });

  it("asks for at least one worktree", () => {
    expect(() => DiskCleanupRequest.parse({ sessionIds: [] })).toThrow();
  });
});
