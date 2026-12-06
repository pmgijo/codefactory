import { z } from "zod";

/**
 * Settings › Storage (`docs/storage.md`): how much space CodeFactory's database takes, and a
 * cleanup anyone can run themselves when it has grown large or slow.
 *
 * The cleanup keeps what the app needs: every session, its final state and its transcript stay,
 * unless the person also asks to delete the transcripts of old archived sessions. What goes is
 * history that later records supersede (each intermediate copy of a session, the streamed pieces
 * of a reply, each step of a tool call), the access tokens of ended sessions, and the space all
 * of it took. A copy of the database is saved first unless the person turns that off.
 */

/** Fewest days of history a cleanup keeps. */
export const STORAGE_KEEP_MIN_DAYS = 1;
/** Most days the setting accepts (about ten years). */
export const STORAGE_KEEP_MAX_DAYS = 3650;
/** Database copies kept in the backups folder; older ones are deleted after each new copy. */
export const STORAGE_BACKUPS_KEPT = 2;

const KeepDays = z.int().min(STORAGE_KEEP_MIN_DAYS).max(STORAGE_KEEP_MAX_DAYS);

/** `settings.storage`: the automatic cleanup, off by default. */
export const StorageSettings = z.object({
  /** Clean up once a day by itself, without a backup copy. */
  autoCleanup: z.boolean().default(false),
  /** History newer than this many days is never touched. */
  keepDays: KeepDays.default(90),
  /** The automatic cleanup also deletes the transcripts of sessions archived before then. */
  deleteTranscripts: z.boolean().default(false),
});
export type StorageSettings = z.infer<typeof StorageSettings>;

/** What a cleanup does: the same choices as the screen's form. */
export const StorageCleanupOptions = z.object({
  /** Only history older than this many days goes. */
  olderThanDays: KeepDays,
  /** Also delete the transcripts of sessions archived before then (the sessions stay listed). */
  deleteTranscripts: z.boolean().default(false),
  /** Save a copy of the database first. */
  backup: z.boolean().default(true),
});
export type StorageCleanupOptions = z.infer<typeof StorageCleanupOptions>;
export type StorageCleanupOptionsInit = z.input<typeof StorageCleanupOptions>;

/** What a cleanup would remove, before it runs. */
export const StorageCleanupPreview = z.object({
  /** History older than this goes. */
  cutoff: z.iso.datetime(),
  /** Records of the log that later ones supersede. */
  events: z.int(),
  /** Transcripts deleted, of sessions archived before the cutoff (0 unless asked). */
  transcripts: z.int(),
  /** Transcript entries those hold. */
  items: z.int(),
  /** Access tokens of ended sessions. */
  tokens: z.int(),
  /** About how many bytes the cleanup frees, unused space already in the file included. */
  bytes: z.int(),
  /** Free space on the disk, for the backup copy; null when unknown. */
  diskFreeBytes: z.int().nullable(),
});
export type StorageCleanupPreview = z.infer<typeof StorageCleanupPreview>;

/** What a cleanup did. */
export const StorageCleanupResult = z.object({
  at: z.iso.datetime(),
  cutoff: z.iso.datetime(),
  /** `manual`: from the screen; `auto`: the daily cleanup. */
  trigger: z.enum(["manual", "auto"]),
  events: z.int(),
  transcripts: z.int(),
  items: z.int(),
  tokens: z.int(),
  sizeBefore: z.int(),
  sizeAfter: z.int(),
  /** The backup copy's file name in the backups folder; null when none was made. */
  backup: z.string().nullable(),
  durationMs: z.int(),
});
export type StorageCleanupResult = z.infer<typeof StorageCleanupResult>;

/** One part of the database and the space it takes. */
export const StoragePart = z.object({
  id: z.enum(["log", "transcripts", "search", "tokens", "other", "unused"]),
  bytes: z.int(),
  /** Records in it; null for parts that aren't counted (`other`, `unused`). */
  rows: z.int().nullable(),
});
export type StoragePart = z.infer<typeof StoragePart>;

/** A database copy in the backups folder. */
export const StorageBackup = z.object({
  name: z.string(),
  bytes: z.int(),
  createdAt: z.iso.datetime(),
});
export type StorageBackup = z.infer<typeof StorageBackup>;

/** `GET /api/storage`: the database's size, by part, and the last cleanup. */
export const StorageStatus = z.object({
  /** The database file, with its write-ahead log. */
  bytes: z.int(),
  /** Where it is, to find it on disk. */
  path: z.string(),
  parts: z.array(StoragePart),
  /** The oldest record of the log; null when it is empty. */
  oldestAt: z.iso.datetime().nullable(),
  sessions: z.object({ total: z.int(), archived: z.int() }),
  lastCleanup: StorageCleanupResult.nullable(),
  backups: z.array(StorageBackup),
  backupsPath: z.string(),
});
export type StorageStatus = z.infer<typeof StorageStatus>;

/** The cutoff of a cleanup that keeps `days` days of history, from `now`. */
export function storageCutoff(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}
