import { execFile } from "node:child_process";
import { existsSync, statfsSync } from "node:fs";
import type {
  ArchiveSessionResponse,
  CleanupCandidate,
  DiskCleanupResult,
  DiskStatus,
  Session,
  Settings,
} from "@codefactory/contracts";
import { finishedReason, idleDays, isLow } from "./finished-worktrees";

/**
 * Disk space and finished worktrees (§9): free space where the worktrees live, read on demand
 * (`statfs`, instant); each finished worktree's size, measured in the background one at a time
 * (`du`, bounded, cached by path), since worktrees of large repositories take a while; and the
 * cleanup of the ones a person chose, through the safe archive (uncommitted changes keep one).
 */

export interface DiskServiceDeps {
  /** The folder the worktrees are in (`<home>/wt`); its disk is the one read. */
  worktreesDir: string;
  home: string;
  sessions: () => Session[];
  settings: () => Settings["worktrees"];
  archive: (sessionId: string) => Promise<ArchiveSessionResponse>;
  /** The size of a folder in bytes, or null when it can't be read; tests script it. */
  measure?: (path: string) => Promise<number | null>;
  now?: () => Date;
}

/** A measured size stays good this long. */
const SIZE_FRESH_MS = 60 * 60 * 1000;
/** One folder's measuring gives up after this long. */
const MEASURE_TIMEOUT_MS = 60_000;

/** `du -sk`: the folder's size, or null where `du` isn't there or takes too long. */
export function duBytes(path: string): Promise<number | null> {
  return new Promise((resolve) => {
    execFile("du", ["-sk", path], { timeout: MEASURE_TIMEOUT_MS }, (error, stdout) => {
      const kb = Number.parseInt(String(stdout).split(/\s/)[0] ?? "", 10);
      resolve(error || !Number.isFinite(kb) ? null : kb * 1024);
    });
  });
}

export class DiskService {
  private readonly sizes = new Map<string, { bytes: number | null; at: number }>();
  private readonly queue: string[] = [];
  private measuring = false;

  constructor(private readonly deps: DiskServiceDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** The disk the worktrees are on: the worktrees folder, or the home before it exists. */
  private volume(): { path: string; free: number; total: number } {
    const path = existsSync(this.deps.worktreesDir) ? this.deps.worktreesDir : this.deps.home;
    try {
      const s = statfsSync(path);
      return { path, free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    } catch {
      return { path, free: 0, total: 0 };
    }
  }

  /** The finished worktrees, newest first, with the sizes measured so far. */
  candidates(): CleanupCandidate[] {
    const now = this.now();
    const { afterDays } = this.deps.settings();
    return this.deps.sessions().flatMap((s) => {
      const reason = finishedReason(s, now, afterDays);
      if (!reason || !s.projectId || !s.worktreePath) return [];
      return [
        {
          sessionId: s.id,
          projectId: s.projectId,
          title: s.title ?? s.purpose,
          reason,
          prNumber: s.pr?.number ?? null,
          idleDays: idleDays(s, now),
          sizeBytes: this.sizes.get(s.worktreePath)?.bytes ?? null,
        },
      ];
    });
  }

  /** `GET /api/disk`: free space, whether it is low, and the finished worktrees. */
  status(): DiskStatus {
    const settings = this.deps.settings();
    const { path, free, total } = this.volume();
    const candidates = this.candidates();
    this.measureLater(this.deps.sessions(), candidates);
    const measured = candidates.filter((c) => c.sizeBytes !== null);
    return {
      path,
      freeBytes: free,
      totalBytes: total,
      low: isLow(free, total, settings.lowDiskFreeGb, settings.lowDiskFreePercent),
      thresholds: {
        minFreeBytes: settings.lowDiskFreeGb * 1024 ** 3,
        minFreePercent: settings.lowDiskFreePercent,
      },
      candidates,
      candidatesBytes: measured.reduce((n, c) => n + (c.sizeBytes ?? 0), 0),
      measuring: this.measuring || this.queue.length > 0,
      checkedAt: this.now().toISOString(),
    };
  }

  /** Queue the candidates' worktrees whose size isn't known or is stale, and work through them. */
  private measureLater(sessions: Session[], candidates: CleanupCandidate[]): void {
    const at = this.now().getTime();
    for (const c of candidates) {
      const path = sessions.find((s) => s.id === c.sessionId)?.worktreePath;
      if (!path || this.queue.includes(path)) continue;
      const known = this.sizes.get(path);
      if (known && at - known.at < SIZE_FRESH_MS) continue;
      this.queue.push(path);
    }
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.measuring) return;
    this.measuring = true;
    try {
      const measure = this.deps.measure ?? duBytes;
      for (let path = this.queue.shift(); path; path = this.queue.shift()) {
        // A worktree on another machine (a remote runner) isn't on this disk.
        const bytes = existsSync(path) ? await measure(path) : null;
        this.sizes.set(path, { bytes, at: this.now().getTime() });
      }
    } finally {
      this.measuring = false;
    }
  }

  /**
   * Clean up the chosen worktrees: each one still finished is archived, which removes its
   * worktree unless it has uncommitted changes (then it is kept, and said so). One that isn't
   * finished any more (it went back to work, got a new pull request) is left alone.
   */
  async cleanup(sessionIds: readonly string[]): Promise<DiskCleanupResult> {
    const now = this.now();
    const { afterDays } = this.deps.settings();
    const byId = new Map(this.deps.sessions().map((s) => [s.id, s]));
    const result: DiskCleanupResult = { removed: [], kept: [], freedBytes: 0 };
    for (const id of sessionIds) {
      const session = byId.get(id);
      if (!session || !finishedReason(session, now, afterDays)) {
        result.kept.push({
          sessionId: id,
          reason: "Not finished: it's in use or has an open pull request",
        });
        continue;
      }
      const size = session.worktreePath
        ? (this.sizes.get(session.worktreePath)?.bytes ?? null)
        : null;
      try {
        const { worktree } = await this.deps.archive(id);
        if (worktree.status === "removed" || worktree.status === "none") {
          result.removed.push({ sessionId: id, freedBytes: size });
          result.freedBytes += size ?? 0;
          if (session.worktreePath) this.sizes.delete(session.worktreePath);
        } else {
          result.kept.push({
            sessionId: id,
            reason:
              worktree.status === "kept_changes"
                ? "It has uncommitted changes, so it was kept"
                : (worktree.message ?? "The removal failed"),
          });
        }
      } catch (error) {
        result.kept.push({
          sessionId: id,
          reason: error instanceof Error ? error.message : "The removal failed",
        });
      }
    }
    return result;
  }
}
