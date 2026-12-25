import type {
  GithubPr,
  RawEventEnvelope,
  Session,
  Settings,
  UserInput,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { errorMessage } from "../errors";
import type { SessionRepo } from "./repo";

/** Most overlapping files named in one notice; the rest are counted. */
const NAMED = 5;

/** A path as GitHub lists it: forward slashes, repository-relative, compared without case. */
function normalize(path: string, worktree: string | null): string {
  let p = path.replaceAll("\\", "/");
  const root = worktree?.replaceAll("\\", "/").replace(/\/+$/, "");
  if (root && p.toLowerCase().startsWith(`${root.toLowerCase()}/`)) p = p.slice(root.length + 1);
  return p.replace(/^\.\//, "").toLowerCase();
}

/**
 * The files of `merged` that `session` edited, in the PR's spelling. Pure. An edit's old name
 * counts too, so a file renamed on one side still matches.
 */
export function overlappingFiles(
  session: Pick<Session, "worktreePath">,
  edited: Iterable<string>,
  merged: readonly string[],
): string[] {
  const mine = new Set<string>();
  for (const path of edited) mine.add(normalize(path, session.worktreePath));
  return merged.filter((path) => mine.has(normalize(path, null)));
}

/** The note a running agent gets. Plain guidance: it never discards work or starts a turn. */
export function overlapNotice(
  pr: Pick<GithubPr, "number" | "title" | "baseBranch">,
  files: string[],
): string {
  const named = files.slice(0, NAMED).map((f) => `\`${f}\``);
  const more = files.length > NAMED ? ` and ${files.length - NAMED} more` : "";
  return [
    `PR #${pr.number} ("${pr.title}") was just merged into ${pr.baseBranch} and changes files you have edited here: ${named.join(", ")}${more}.`,
    `At the next safe point, before you push or open your pull request, fetch ${pr.baseBranch} and check whether those changes conflict with yours.`,
    "Keep both your work and theirs, integrate only if needed, then rerun the affected tests. Don't discard your edits or force-push.",
  ].join(" ");
}

export interface MergeOverlapDeps {
  store: EventStore;
  repo: SessionRepo;
  settings: () => Settings;
  /** Every path the merged PR touched, old names of renames included. */
  prPaths: (pr: GithubPr) => Promise<string[]>;
  /** Steer a running turn (`SessionService.steer`); throws when it can't. */
  steer: (sessionId: string, input: UserInput) => Promise<void>;
  log?: (message: string) => void;
}

/**
 * Overlap warnings (`sessions.mergeOverlap`): when a pull request of a project merges, every
 * other agent session of that project that is in a turn, and whose edits touch a file the PR
 * changed, is told so in its running turn. Nothing is sent to a session between turns, so no
 * turn is started or queued; each session hears about each merged PR once.
 */
export class MergeOverlap {
  private unsubscribe: (() => void) | undefined;
  private chain: Promise<void> = Promise.resolve();
  /** `<sessionId>#<pr number>` already told (in memory: a restart replays no merges). */
  private readonly told = new Set<string>();

  constructor(private readonly deps: MergeOverlapDeps) {}

  start(): void {
    this.unsubscribe = this.deps.store.subscribe((events) => {
      if (!events.some((e) => e.type === "pr.merged")) return;
      setImmediate(() => this.enqueue(() => this.onEvents(events)));
    });
  }

  stop(): void {
    this.unsubscribe?.();
  }

  /** Resolves once the work queued so far is done (tests). */
  idle(): Promise<void> {
    return this.chain;
  }

  private enqueue(work: () => Promise<unknown>): void {
    this.chain = this.chain.then(work).then(
      () => undefined,
      (error: unknown) => this.deps.log?.(`merge overlap: ${errorMessage(error)}`),
    );
  }

  private async onEvents(events: RawEventEnvelope[]): Promise<void> {
    if (!this.deps.settings().sessions.mergeOverlap) return;
    for (const e of events) {
      if (e.type !== "pr.merged") continue;
      const { pr } = e.payload as { pr: GithubPr };
      await this.onMerged(pr);
    }
  }

  private async onMerged(pr: GithubPr): Promise<void> {
    const running = this.deps.repo
      .unarchivedAgents(pr.projectId, ["running"])
      .filter((s) => s.id !== pr.sessionId && s.branch !== pr.headBranch && s.worktreePath)
      .filter((s) => !s.baseBranch || s.baseBranch === pr.baseBranch)
      .filter((s) => !this.told.has(`${s.id}#${pr.number}`));
    if (running.length === 0) return;
    const merged = await this.deps.prPaths(pr);
    for (const session of running) {
      const edited = this.deps.repo
        .fileEdits(session.id)
        .flatMap((call) => call.changes.flatMap((c) => [c.path, c.previousPath ?? c.path]));
      const files = overlappingFiles(session, edited, merged);
      if (files.length === 0) continue;
      this.told.add(`${session.id}#${pr.number}`);
      try {
        await this.deps.steer(session.id, {
          text: overlapNotice(pr, files),
          attachments: [],
          from: "codefactory",
        });
        this.deps.log?.(`merge overlap: told ${session.id} about PR #${pr.number}`);
      } catch (error) {
        // The turn ended meanwhile, or its provider can't be steered: nothing else is tried.
        this.deps.log?.(`merge overlap for session ${session.id}: ${errorMessage(error)}`);
      }
    }
  }
}
