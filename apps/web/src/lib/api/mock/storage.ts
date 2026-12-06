import {
  StorageCleanupOptions,
  type StorageCleanupResult,
  type StorageStatus,
  storageCutoff,
} from "@codefactory/contracts";
import type { StorageApi } from "../storage-api";

const MB = 1024 * 1024;

/**
 * The mock client's storage (`docs/storage.md`): a database of a few hundred megabytes that a
 * cleanup shrinks, with no real file behind it.
 */
export function mockStorageApi(): StorageApi {
  let log = 412 * MB;
  let tokens = 58 * MB;
  let last: StorageCleanupResult | null = null;
  const transcripts = 96 * MB;
  const status = (): StorageStatus => {
    const parts = [
      { id: "log" as const, bytes: log, rows: Math.round(log / 1400) },
      { id: "transcripts" as const, bytes: transcripts, rows: 41_200 },
      { id: "search" as const, bytes: 18 * MB, rows: 39_800 },
      { id: "tokens" as const, bytes: tokens, rows: Math.round(tokens / 420) },
      { id: "other" as const, bytes: 9 * MB, rows: null },
      { id: "unused" as const, bytes: 0, rows: null },
    ];
    return {
      bytes: parts.reduce((n, p) => n + p.bytes, 0),
      path: "~/.codefactory/codefactory.db",
      parts,
      oldestAt: "2026-08-14T09:12:00.000Z",
      sessions: { total: 214, archived: 187 },
      lastCleanup: last,
      backups: last?.backup
        ? [{ name: last.backup, bytes: last.sizeAfter, createdAt: last.at }]
        : [],
      backupsPath: "~/.codefactory/backups/database",
    };
  };
  return {
    async status() {
      return status();
    },
    async preview(init) {
      const o = StorageCleanupOptions.parse(init);
      const share = Math.min(1, o.olderThanDays <= 30 ? 0.95 : o.olderThanDays <= 90 ? 0.8 : 0.5);
      return {
        cutoff: storageCutoff(new Date(), o.olderThanDays),
        events: Math.round((log * share) / 1400),
        transcripts: o.deleteTranscripts ? 120 : 0,
        items: o.deleteTranscripts ? 28_000 : 0,
        tokens: Math.round(tokens / 420),
        bytes: Math.round(log * share + tokens + (o.deleteTranscripts ? transcripts * 0.7 : 0)),
        diskFreeBytes: 120 * 1024 * MB,
      };
    },
    async cleanup(init) {
      const o = StorageCleanupOptions.parse(init);
      const preview = await this.preview(o);
      const before = status().bytes;
      log = Math.max(8 * MB, log - (preview.bytes - tokens));
      tokens = 0;
      const at = new Date().toISOString();
      last = {
        at,
        cutoff: preview.cutoff,
        trigger: "manual",
        events: preview.events,
        transcripts: preview.transcripts,
        items: preview.items,
        tokens: preview.tokens,
        sizeBefore: before,
        sizeAfter: status().bytes,
        backup: o.backup ? `codefactory-${at.replace(/[:.]/g, "-")}.db` : null,
        durationMs: 2400,
      };
      return last;
    },
  };
}
