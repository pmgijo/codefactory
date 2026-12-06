import { describe, expect, it } from "vitest";
import {
  Settings,
  StorageCleanupOptions,
  StorageCleanupResult,
  StorageStatus,
  storageCutoff,
} from "../src";

describe("storage", () => {
  it("keeps the daily cleanup off, and transcripts, until asked", () => {
    expect(Settings.parse({}).storage).toEqual({
      autoCleanup: false,
      keepDays: 90,
      deleteTranscripts: false,
    });
    expect(Settings.safeParse({ storage: { keepDays: 0 } }).success).toBe(false);
    expect(StorageCleanupOptions.parse({ olderThanDays: 30 })).toEqual({
      olderThanDays: 30,
      deleteTranscripts: false,
      backup: true,
    });
  });

  it("round-trips a status with its last cleanup", () => {
    const lastCleanup = StorageCleanupResult.parse({
      at: "2026-12-06T10:00:00.000Z",
      cutoff: "2026-11-06T10:00:00.000Z",
      trigger: "manual",
      events: 305_821,
      transcripts: 0,
      items: 0,
      tokens: 138_552,
      sizeBefore: 573_337_600,
      sizeAfter: 90_402_816,
      backup: "codefactory-2026-12-06T10-00-00-000Z.db",
      durationMs: 3590,
    });
    const status = StorageStatus.parse({
      bytes: 90_402_816,
      path: "/home/me/.codefactory/codefactory.db",
      parts: [{ id: "log", bytes: 1024, rows: 3 }],
      oldestAt: null,
      sessions: { total: 2, archived: 1 },
      lastCleanup,
      backups: [],
      backupsPath: "/home/me/.codefactory/backups/database",
    });
    expect(StorageStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
    expect(storageCutoff(new Date("2026-12-06T10:00:00.000Z"), 30)).toBe(
      "2026-11-06T10:00:00.000Z",
    );
  });
});
