import {
  ACTIVE_SESSION_STATUSES,
  type GithubPr,
  type RawEventEnvelope,
  type Session,
  type SessionStatus,
  type Settings,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { errorMessage } from "../errors";
import { isFactorySession } from "../factory/starter";
import type { SessionRepo, StoredStartMeta } from "./repo";

/** Sessions working or about to, or blocked on the user: archived only once that's over. */
const BUSY: ReadonlySet<SessionStatus> = new Set(ACTIVE_SESSION_STATUSES);

/**
 * The merged or closed pull request `session` would be archived for, or null: an agent session,
 * not archived, not the factory's (it archives its own, §10.1), whose PR is merged or closed
 * (`merged`, from a `pr.merged` or `pr.closed` event the session's link may not show yet; a
 * session that moved on to another PR is left alone) and wasn't archived for that PR before
 * (`archivedOnMerge`), so a session the user unarchived stays. Busy or not: see
 * `archiveOnMergeDue`. Pure.
 */
export function mergedPrToArchive(
  session: Session,
  meta: StoredStartMeta | null,
  merged: number | null = null,
): number | null {
  if (session.role !== "agent" || session.archivedAt) return null;
  if (isFactorySession(session)) return null;
  const number =
    merged !== null && (!session.pr || session.pr.number === merged)
      ? merged
      : session.pr?.state === "merged" || session.pr?.state === "closed"
        ? session.pr.number
        : null;
  if (number === null) return null;
  return (meta?.archivedOnMerge ?? []).includes(number) ? null : number;
}

/** Whether `session` is archived now: a merged PR to archive it for, and not working or waiting on the user. Pure. */
export function archiveOnMergeDue(
  session: Session,
  meta: StoredStartMeta | null,
  merged: number | null = null,
): boolean {
  return mergedPrToArchive(session, meta, merged) !== null && !BUSY.has(session.status);
}

export interface ArchiveOnMergeDeps {
  store: EventStore;
  repo: SessionRepo;
  settings: () => Settings;
  /** The normal archive (`WorktreeCleanup.archive`), never forced. */
  archive: (id: string) => Promise<unknown>;
  /** How often the catch-up runs (default hourly). */
  intervalMs?: number;
  /** Delay before the first catch-up after start (default one minute). */
  initialDelayMs?: number;
  log?: (message: string) => void;
}

/**
 * Archive on merge (§9, `sessions.archiveOnMerge`): when a session's pull request merges or is
 * closed without merging, the session is archived through the normal archive path, which removes
 * its worktree unless it has uncommitted changes and keeps the branch, checkpoints and
 * transcript. A session in a turn or waiting on the user is archived once that is over. An hourly
 * catch-up (and one shortly after start) archives sessions an event missed.
 */
export class ArchiveOnMerge {
  private unsubscribe: (() => void) | undefined;
  private timer: NodeJS.Timeout | undefined;
  private chain: Promise<void> = Promise.resolve();
  /** Sessions whose PR merged (by number) and that aren't archived yet, checked on every event batch. */
  private readonly waiting = new Map<string, number>();

  constructor(private readonly deps: ArchiveOnMergeDeps) {}

  start(): void {
    this.unsubscribe = this.deps.store.subscribe((events) => {
      // After commit, and after the merge follow-up has updated the session's PR link.
      setImmediate(() => this.enqueue(() => this.onEvents(events)));
    });
    const interval = this.deps.intervalMs ?? 60 * 60_000;
    const first = setTimeout(() => {
      this.enqueue(() => this.catchUp());
      this.timer = setInterval(() => this.enqueue(() => this.catchUp()), interval);
      this.timer.unref?.();
    }, this.deps.initialDelayMs ?? 60_000);
    first.unref?.();
    this.timer = first;
  }

  stop(): void {
    this.unsubscribe?.();
    clearTimeout(this.timer);
    clearInterval(this.timer);
  }

  /** Resolves once the work queued so far is done (tests). */
  idle(): Promise<void> {
    return this.chain;
  }

  /** Archive every merged session that is due. Returns the archived ids. */
  async catchUp(): Promise<string[]> {
    if (!this.deps.settings().sessions.archiveOnMerge) return [];
    const archived: string[] = [];
    for (const session of this.deps.repo.unarchivedMerged()) {
      if (await this.tryArchive(session.id)) archived.push(session.id);
    }
    return archived;
  }

  private enqueue(work: () => Promise<unknown>): void {
    this.chain = this.chain.then(work).then(
      () => undefined,
      (error: unknown) => this.deps.log?.(`archive on merge: ${errorMessage(error)}`),
    );
  }

  private async onEvents(events: RawEventEnvelope[]): Promise<void> {
    if (!this.deps.settings().sessions.archiveOnMerge) {
      this.waiting.clear();
      return;
    }
    for (const e of events) {
      if (e.type !== "pr.merged" && e.type !== "pr.closed") continue;
      const { pr } = e.payload as { pr: GithubPr };
      if (pr.sessionId) this.waiting.set(pr.sessionId, pr.number);
    }
    for (const [id, number] of [...this.waiting]) await this.tryArchive(id, number);
  }

  /**
   * Archive the session if it's due. A busy one stays in `waiting` for a later batch; one that
   * isn't due for any other reason is dropped from it.
   */
  private async tryArchive(id: string, merged: number | null = null): Promise<boolean> {
    const found = this.deps.repo.find(id);
    const number = found ? mergedPrToArchive(found.session, found.startMeta, merged) : null;
    if (!found || number === null) {
      this.waiting.delete(id);
      return false;
    }
    if (BUSY.has(found.session.status)) {
      this.waiting.set(id, number);
      return false;
    }
    this.waiting.delete(id);
    // Recorded first, so an unarchive during the archive itself still sticks.
    this.deps.repo.setStartMeta(id, (meta) => withArchivedOnMerge(meta, number));
    try {
      await this.deps.archive(id);
      this.deps.log?.(`archive on merge: archived ${id} (PR #${number} merged or closed)`);
      return true;
    } catch (error) {
      this.deps.log?.(`archive on merge for session ${id}: ${errorMessage(error)}`);
      return false;
    }
  }
}

function withArchivedOnMerge(meta: StoredStartMeta | null, number: number): StoredStartMeta {
  const base: StoredStartMeta = meta ?? {
    workspaceMode: "worktree",
    workspaceFallback: null,
    forced: null,
    queuedBehind: [],
  };
  const done = base.archivedOnMerge ?? [];
  return {
    ...base,
    archivedOnMerge: done.includes(number) ? done : [...done, number].slice(-20),
  };
}
