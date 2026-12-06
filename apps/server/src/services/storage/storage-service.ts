import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  STORAGE_BACKUPS_KEPT,
  type StorageBackup,
  StorageCleanupOptions,
  type StorageCleanupOptionsInit,
  type StorageCleanupPreview,
  StorageCleanupResult,
  type StoragePart,
  type StorageSettings,
  type StorageStatus,
  storageCutoff,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import {
  countPrune,
  measure,
  type PruneParams,
  prune,
  pruneRevokedTokens,
  REVOKED_TOKEN_KEEP_MS,
  unusedBytes,
} from "./prune";

/**
 * Settings › Storage (`docs/storage.md`): the database's size by part, a preview of a cleanup,
 * the cleanup itself (a backup copy first, then the records later ones supersede, then the file
 * compacted), and the daily runs: revoked access tokens always, the cleanup when it is on.
 *
 * SQLite is synchronous here, so a cleanup holds the server for its few seconds; nothing else
 * writes meanwhile.
 */

export interface StorageServiceDeps {
  db: DatabaseSync;
  /** The database file. */
  file: string;
  /** Where backup copies go. */
  backupDir: string;
  /** Where the last cleanup's result is kept. */
  resultFile: string;
  settings: () => StorageSettings;
  now?: () => Date;
  intervalMs?: number;
  initialDelayMs?: number;
  log?: (message: string) => void;
}

const BACKUP_PREFIX = "codefactory-";

const sizeOf = (file: string) => (existsSync(file) ? statSync(file).size : 0);

export class StorageService {
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: StorageServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** The database file and its write-ahead log. */
  private fileBytes(): number {
    return sizeOf(this.deps.file) + sizeOf(`${this.deps.file}-wal`);
  }

  status(): StorageStatus {
    const { db } = this.deps;
    const oldest = db.prepare("SELECT min(ts) AS ts FROM events").get() as { ts: string | null };
    const sessions = db
      .prepare("SELECT count(*) AS total, count(archived_at) AS archived FROM sessions")
      .get() as { total: number; archived: number };
    return {
      bytes: this.fileBytes(),
      path: this.deps.file,
      parts: measure(db).parts as StoragePart[],
      oldestAt: oldest.ts ?? null,
      sessions: { total: Number(sessions.total), archived: Number(sessions.archived) },
      lastCleanup: this.lastCleanup(),
      backups: this.backups(),
      backupsPath: this.deps.backupDir,
    };
  }

  private params(options: StorageCleanupOptions): PruneParams {
    const now = this.now();
    return {
      cutoff: storageCutoff(now, options.olderThanDays),
      deleteTranscripts: options.deleteTranscripts,
      revokedBefore: new Date(now.getTime() - REVOKED_TOKEN_KEEP_MS).toISOString(),
    };
  }

  private diskFree(): number | null {
    try {
      mkdirSync(this.deps.backupDir, { recursive: true });
      const s = statfsSync(this.deps.backupDir);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return null;
    }
  }

  /** What a cleanup with `init` would remove. */
  preview(init: StorageCleanupOptionsInit): StorageCleanupPreview {
    const options = StorageCleanupOptions.parse(init);
    const p = this.params(options);
    const counts = countPrune(this.deps.db, p);
    return {
      cutoff: p.cutoff,
      events: counts.events,
      transcripts: counts.transcripts,
      items: counts.items,
      tokens: counts.tokens,
      bytes: counts.bytes + unusedBytes(this.deps.db),
      diskFreeBytes: this.diskFree(),
    };
  }

  /** Run a cleanup: a backup copy first unless turned off, then remove, then compact. */
  cleanup(
    init: StorageCleanupOptionsInit,
    trigger: StorageCleanupResult["trigger"] = "manual",
  ): StorageCleanupResult {
    const options = StorageCleanupOptions.parse(init);
    const { db } = this.deps;
    const started = this.now();
    const sizeBefore = this.fileBytes();
    const backup = options.backup ? this.backup(sizeBefore) : null;
    const removed = prune(db, this.params(options));
    // Compact the file so the space goes back to the disk, and empty the write-ahead log.
    db.exec("VACUUM");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const result = StorageCleanupResult.parse({
      at: this.now().toISOString(),
      cutoff: storageCutoff(started, options.olderThanDays),
      trigger,
      ...removed,
      sizeBefore,
      sizeAfter: this.fileBytes(),
      backup,
      durationMs: Math.max(0, this.now().getTime() - started.getTime()),
    });
    writeFileSync(this.deps.resultFile, `${JSON.stringify(result, null, 2)}\n`);
    this.deps.log?.(
      `storage: cleaned up (${trigger}): ${removed.events} log records, ${removed.items} transcript entries, ${removed.tokens} tokens; ${sizeBefore} -> ${result.sizeAfter} bytes`,
    );
    return result;
  }

  /** A consistent, compact copy of the database in the backups folder; older copies go. */
  private backup(sizeBefore: number): string {
    const free = this.diskFree();
    if (free !== null && free < sizeBefore * 1.1) {
      throw badRequest(
        "There isn't enough free disk space for the backup copy. Free some space, or clean up without a backup.",
        "storage_no_space",
      );
    }
    const stamp = this.now().toISOString().replace(/[:.]/g, "-");
    const name = `${BACKUP_PREFIX}${stamp}.db`;
    const target = join(this.deps.backupDir, name);
    this.deps.db.prepare("VACUUM INTO ?").run(target);
    for (const old of this.backups().slice(STORAGE_BACKUPS_KEPT)) {
      rmSync(join(this.deps.backupDir, old.name), { force: true });
    }
    return name;
  }

  /** The database copies in the backups folder, newest first. */
  backups(): StorageBackup[] {
    if (!existsSync(this.deps.backupDir)) return [];
    return readdirSync(this.deps.backupDir)
      .filter((n) => n.startsWith(BACKUP_PREFIX) && n.endsWith(".db"))
      .map((name) => {
        const s = statSync(join(this.deps.backupDir, name));
        return { name, bytes: s.size, createdAt: s.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  lastCleanup(): StorageCleanupResult | null {
    try {
      const parsed = StorageCleanupResult.safeParse(
        JSON.parse(readFileSync(this.deps.resultFile, "utf8")),
      );
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /**
   * The daily run: revoked access tokens always go; the cleanup runs when it is on and there is
   * something to remove, without a backup copy.
   */
  daily(): void {
    const now = this.now();
    const tokens = pruneRevokedTokens(
      this.deps.db,
      new Date(now.getTime() - REVOKED_TOKEN_KEEP_MS).toISOString(),
    );
    if (tokens > 0) this.deps.log?.(`storage: deleted ${tokens} revoked access tokens`);
    const s = this.deps.settings();
    if (!s.autoCleanup) return;
    const options = {
      olderThanDays: s.keepDays,
      deleteTranscripts: s.deleteTranscripts,
      backup: false,
    };
    const preview = this.preview(options);
    if (preview.events + preview.items === 0) return;
    this.cleanup(options, "auto");
  }

  start(): void {
    const run = () => {
      try {
        this.daily();
      } catch (error) {
        this.deps.log?.(`storage: daily cleanup failed: ${(error as Error).message}`);
      }
    };
    const first = setTimeout(
      () => {
        run();
        this.timer = setInterval(run, this.deps.intervalMs ?? 24 * 3600_000);
        this.timer.unref?.();
      },
      this.deps.initialDelayMs ?? 10 * 60_000,
    );
    first.unref?.();
    this.timer = first;
  }

  stop(): void {
    clearTimeout(this.timer);
    clearInterval(this.timer);
  }
}
