import {
  CHECK_RUN_NOTICE,
  checksOf,
  type DiffRulesResult,
  GATE_RESULTS_MAX,
  type GateAllowance,
  type GithubPr,
  githubPrId,
  type MergePrRequest,
  PR_GATE_REVISES_MAX,
  type PrAllowFindingRequest,
  type PrGateRecord,
  type PrGatesResponse,
  type Project,
  type ProjectCheck,
  parseGithubPrId,
  prGates,
  type RawEventEnvelope,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import type { EventStore } from "../../events/store";
import { badRequest, conflict, errorMessage } from "../errors";
import { type DiffFile, diffRules } from "../factory/diff-rules";
import { gatesToRun } from "../factory/pr-gates";
import type { InboxService } from "../inbox-service";
import { readProjectConfig } from "../projects/project-config";
import type { RunnerPort } from "../runner-port";
import type { SessionRepo } from "../sessions/repo";
import { AutoReview, type AutoReviewDeps } from "./auto-review";
import { mergeAllowanceOf, mergeAllowed, mergeObstacle, mergeRefusal } from "./merge-check";
import { raiseStillFailing, reviseMessage, settleStillFailing } from "./revise";
import { SESSION_GATE_RETRY_MS, SessionGateRuns } from "./runs";
import { failuresAt, prGateStanding, resultsAt, sessionGated } from "./standing";
import type { PrGateStore } from "./store";

/** A pull request's changed files with their patches, as GitHub lists them at one head. */
export interface PrPatches {
  files: DiffFile[];
  /** False when GitHub's list stops short. */
  complete: boolean;
}

export interface PrGatesDeps {
  store: EventStore;
  records: PrGateStore;
  repo: SessionRepo;
  inbox: InboxService;
  /** The project, or undefined when it is gone. */
  project: (projectId: string) => Project | undefined;
  /** The pull request as last synced from GitHub. */
  pr: (projectId: string, number: number) => GithubPr | undefined;
  /** What the pull request changes at `head`; null when GitHub doesn't know the commit. */
  patches: (pr: GithubPr, head: string) => Promise<PrPatches | null>;
  runnerOf: (sessionId: string) => RunnerPort;
  /** Commands of the failing gates that fail on the default branch too (the guard). */
  onBase: (project: Project, session: Session, failing: ProjectCheck[]) => Promise<string[]>;
  /** The session's turn checks run, or a message waits for it. */
  busy: (sessionId: string) => boolean;
  /** Send CodeFactory's message to the session (queued behind a running turn). */
  send: (sessionId: string, input: UserInput) => Promise<unknown>;
  /**
   * What the default review of a pull request needs (`auto-review.ts`). Absent: CodeFactory
   * starts no review by itself.
   */
  review?: Pick<AutoReviewDeps, "providers" | "runnable" | "review" | "stop">;
  now?: () => Date;
  log?: (message: string) => void;
}

const OPEN = new Set(["open", "draft"]);
const short = (sha: string | null) => sha?.slice(0, 7) ?? "an unknown commit";

/**
 * Gates on a session's pull request (§9): after a pull request event or the end of a turn, the
 * head's diff rules are read and the `pr` gates it still owes run in the session's worktree;
 * what fails goes back to the session once per head, and a person may allow a finding.
 */
export class PrGatesService {
  readonly runs: SessionGateRuns;
  private unsubscribe: (() => void) | undefined;
  private chain: Promise<void> = Promise.resolve();
  private readonly now: () => Date;
  private readonly autoReview: AutoReview | undefined;

  constructor(private readonly deps: PrGatesDeps) {
    this.now = deps.now ?? (() => new Date());
    this.autoReview = deps.review
      ? new AutoReview({
          ...deps.review,
          records: deps.records,
          repo: deps.repo,
          now: this.now,
          log: deps.log,
        })
      : undefined;
    this.runs = new SessionGateRuns({
      records: deps.records,
      repo: deps.repo,
      runnerOf: deps.runnerOf,
      onBase: deps.onBase,
      busy: deps.busy,
      now: this.now,
      log: deps.log,
    });
  }

  start(): void {
    this.unsubscribe = this.deps.store.subscribe((events) => this.onEvents(events));
  }

  stop(): void {
    this.unsubscribe?.();
  }

  /** Resolves once the events seen so far are handled and no run is in flight (tests). */
  async idle(): Promise<void> {
    for (let before: Promise<void> | undefined; before !== this.chain; ) {
      before = this.chain;
      await before;
      await this.runs.idle();
    }
  }

  /** `GET /api/prs/:id/gates`: the record and where the gates stand on the head. */
  view(prId: string): PrGatesResponse {
    const { projectId, number } = this.parse(prId);
    const record = this.deps.records.find(projectId, number);
    const pr = this.deps.pr(projectId, number);
    const project = this.deps.project(projectId);
    const session = pr ? this.sessionOf(pr) : undefined;
    const head = pr?.headSha ?? null;
    const defined = project ? this.gatesOf(project) : [];
    const waiting = pr && session && head ? this.waitingFor(pr, session, head) : null;
    const standing = prGateStanding({
      gated: Boolean(session && sessionGated(session)),
      head,
      defined,
      record,
      running: head ? this.runs.running(githubPrId(projectId, number), head) : null,
      waiting,
    });
    return { record: record ?? null, standing };
  }

  /**
   * A person's merge in CodeFactory (`GithubService.mergePr` asks before it merges): refused
   * while the head's gates are red or haven't finished, unless the request allows it with a
   * reason, which is recorded for that head before GitHub is asked. Nothing is refused for gates
   * that are off or passed, or for a pull request nothing gated.
   */
  checkMerge(prId: string, req: Pick<MergePrRequest, "sha" | "allowRedGates">): void {
    const { projectId, number } = this.parse(prId);
    // An allowance covers the head the person was looking at, so it has to name it. The route's
    // schema says so too; this holds for any other caller, and whether or not anything is red.
    if (req.allowRedGates && !req.sha) {
      throw badRequest(
        "allowRedGates needs `sha`: name the head the allowance covers",
        "allowance_needs_sha",
      );
    }
    const { record, standing } = this.view(prId);
    const why = mergeObstacle(standing);
    const head = standing.head;
    if (!why || !head) return;
    // What was checked is what merges: a request for another head isn't covered, and no
    // allowance is recorded for it.
    if (req.sha && req.sha !== head) {
      throw conflict(
        `The pull request's head is ${short(head)}, not ${short(req.sha)}: it moved. Look at it again before merging`,
        "stale_head",
      );
    }
    if (req.allowRedGates) {
      const allowance = mergeAllowanceOf(head, why, standing, req.allowRedGates, this.now());
      this.deps.records.update(projectId, number, (r) => ({
        ...r,
        mergeAllowances: [...r.mergeAllowances, allowance].slice(-GATE_RESULTS_MAX),
      }));
      return;
    }
    // An allowance already recorded for this head stands: a merge GitHub refused can be tried
    // again without asking twice.
    if (mergeAllowed(record, head, why)) return;
    throw mergeRefusal(why, standing);
  }

  /** A person allows one finding of the pull request's head, saying why. */
  allow(prId: string, req: PrAllowFindingRequest): PrGatesResponse {
    const { projectId, number } = this.parse(prId);
    const pr = this.deps.pr(projectId, number);
    if (!pr || !OPEN.has(pr.state)) {
      throw conflict(`Pull request #${number} isn't open`, "no_open_pr");
    }
    const record = this.deps.records.find(projectId, number);
    const read = record?.diffRules?.head === pr.headSha ? record.diffRules : null;
    const finding = read?.findings.find((f) => f.key === req.key);
    if (!finding) {
      throw conflict(
        "That finding isn't on the pull request's head any more: it was removed or changed, and a changed finding needs its own allowance",
        "finding_not_found",
      );
    }
    if (record?.allowances.some((a) => a.key === req.key)) {
      throw conflict("That finding is allowed already", "finding_allowed");
    }
    const allowance: GateAllowance = {
      key: finding.key,
      rule: finding.rule,
      path: finding.path,
      text: finding.text,
      by: "user",
      reason: req.reason,
      at: this.now().toISOString(),
    };
    this.deps.records.update(projectId, number, (r) => ({
      ...r,
      allowances: [...r.allowances, allowance],
    }));
    this.soon(pr.projectId, pr.number);
    return this.view(prId);
  }

  private parse(prId: string): { projectId: string; number: number } {
    const parsed = parseGithubPrId(prId);
    if (!parsed) throw badRequest("PR ids look like <projectId>:<number>", "invalid_pr_id");
    return parsed;
  }

  private gatesOf(project: Project): ProjectCheck[] {
    return prGates(checksOf(readProjectConfig(project.path)));
  }

  /**
   * The session the pull request's gates run in: the newest agent session linked to it that
   * still has its worktree. A session that took the work over reads the same record.
   */
  private sessionOf(pr: GithubPr): Session | undefined {
    const linked = this.deps.repo
      .list({ projectId: pr.projectId, role: "agent" })
      .filter((s) => s.pr?.number === pr.number || s.id === pr.sessionId)
      .filter((s) => !s.archivedAt && !s.worktreeRemovedAt);
    return linked.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  }

  /** What a run on `head` waits for, or null when one may start. */
  private waitingFor(pr: GithubPr, session: Session, head: string): string | null {
    if (session.status !== "idle") return "Waiting for the session's turn to end";
    if (this.deps.busy(session.id)) return "Waiting for the session's checks and messages";
    if (pr.mergeable === "conflicting") return "Waiting for the merge conflicts to be resolved";
    const stop = this.runs.stopped(githubPrId(pr.projectId, pr.number), head);
    if (stop?.kind === "off_head" && session.updatedAt === stop.sessionAt) {
      return `The session's worktree is at ${short(stop.at)}, not the pull request's head ${short(head)}: its commits have to be pushed before the gates run. Nothing was moved`;
    }
    if (stop?.kind === "error" && this.now().getTime() - stop.when < SESSION_GATE_RETRY_MS) {
      return `Couldn't run them (${stop.detail}): trying again`;
    }
    return null;
  }

  private onEvents(events: RawEventEnvelope[]): void {
    for (const e of events) {
      if (e.type.startsWith("pr.")) {
        const { pr } = e.payload as { pr: GithubPr };
        if (OPEN.has(pr.state)) this.soon(pr.projectId, pr.number);
        continue;
      }
      if (!e.sessionId) continue;
      const sessionId = e.sessionId;
      // A turn in the worktree ends a run there: its results would be of a tree that moved.
      if (e.type === "agent.turn.started") this.runs.cancelFor(sessionId);
      if (e.type === "session.updated") {
        const { session } = e.payload as { session: Session };
        if (session.archivedAt || session.worktreeRemovedAt) this.runs.cancelFor(sessionId);
      }
      // After a turn, and after the turn checks that follow it (their card closes). Two hops,
      // so the checks loop, which starts one hop after the same event, is seen as running.
      const turnEnded = e.type === "agent.turn.completed";
      const checksEnded = e.type === "agent.item.completed" && isCheckCard(e.payload);
      if (turnEnded || checksEnded) {
        setImmediate(() => setImmediate(() => this.afterSession(sessionId)));
      }
    }
  }

  private afterSession(sessionId: string): void {
    const session = this.deps.repo.find(sessionId)?.session;
    if (session?.projectId && session.pr) this.soon(session.projectId, session.pr.number);
  }

  /** Look at the pull request again, after what is already queued. */
  private soon(projectId: string, number: number): void {
    this.chain = this.chain
      .then(() => this.advance(projectId, number))
      .catch((error: unknown) =>
        this.deps.log?.(`pr gates of ${projectId}:${number}: ${errorMessage(error)}`),
      );
  }

  private async advance(projectId: string, number: number): Promise<void> {
    const pr = this.deps.pr(projectId, number);
    const project = this.deps.project(projectId);
    const head = pr?.headSha;
    if (!pr || !project || !head || !OPEN.has(pr.state)) return;
    const session = this.sessionOf(pr);
    if (!session) return;
    // A default review still running on an older head is stale: it starts again for this one.
    await this.autoReview?.retireStale(pr, head);
    // Checks off: nothing is gated, and the review starts at once.
    if (!sessionGated(session)) return this.reviewWhenDue(pr, project, session, head);
    await this.readRules(pr, head);
    const id = githubPrId(projectId, number);
    const defined = this.gatesOf(project);
    const owed = gatesToRun(defined, resultsAt(this.deps.records.find(projectId, number), head));
    if (owed.length === 0) {
      await this.settle(pr, session, head, defined);
      // Gates first, then the review: only once they passed on this head.
      return this.reviewWhenDue(pr, project, session, head);
    }
    if (this.runs.isRunning(id) || this.waitingFor(pr, session, head)) return;
    this.runs.start(id, project, session, head, owed, () => this.soon(projectId, number));
  }

  /**
   * Start the pull request's default review when it is due (`AutoReview.startWhenDue`): the
   * gates passed on the head, or are off. While they fail or wait, no review starts.
   */
  private async reviewWhenDue(
    pr: GithubPr,
    project: Project,
    session: Session,
    head: string,
  ): Promise<void> {
    if (!this.autoReview || this.deps.busy(session.id)) return;
    const { record, standing } = this.view(githubPrId(pr.projectId, pr.number));
    if (standing.head !== head) return;
    const at = record ?? undefined;
    await this.autoReview.startWhenDue(pr, project, session, head, standing.state, at);
  }

  /** Read the diff rules once per head, from the head's patches. */
  private async readRules(pr: GithubPr, head: string): Promise<void> {
    if (this.deps.records.find(pr.projectId, pr.number)?.diffRules?.head === head) return;
    const patches = await this.deps.patches(pr, head).catch((error: unknown) => {
      this.deps.log?.(`pr gates of #${pr.number}: diff rules: ${errorMessage(error)}`);
      return null;
    });
    if (!patches) return;
    const found = diffRules(patches.files, { complete: patches.complete });
    const result: DiffRulesResult = { head, ...found, at: this.now().toISOString() };
    this.deps.records.update(pr.projectId, pr.number, (r) => ({ ...r, diffRules: result }));
  }

  /**
   * Every gate ran on the head and its lines were read: what fails goes back to the session,
   * once per head. After `PR_GATE_REVISES_MAX` heads in a row the person hears instead.
   */
  private async settle(
    pr: GithubPr,
    session: Session,
    head: string,
    defined: ProjectCheck[],
  ): Promise<void> {
    const record = this.deps.records.find(pr.projectId, pr.number);
    if (!record || record.diffRules?.head !== head) return;
    const { gates, findings } = failuresAt(record, head, defined);
    if (gates.length === 0 && findings.length === 0) {
      settleStillFailing(this.deps.inbox, record.id);
      if (record.revises > 0) this.change(record, (r) => ({ ...r, revises: 0 }));
      return;
    }
    if (record.revised?.head === head) return;
    const revised = { head, sessionId: session.id, at: this.now().toISOString() };
    if (record.revises >= PR_GATE_REVISES_MAX) {
      this.change(record, (r) => ({ ...r, revised }));
      const detail = this.view(record.id).standing.detail;
      raiseStillFailing(this.deps.inbox, record.id, session, pr, detail, this.now());
      return;
    }
    // Recorded first, so a repeated event can't send it twice while this one is on its way.
    this.change(record, (r) => ({ ...r, revised, revises: r.revises + 1 }));
    const text = reviseMessage(pr, head, gates, findings);
    await this.deps
      .send(session.id, { text, attachments: [], from: "codefactory" })
      .catch((error: unknown) =>
        this.deps.log?.(`pr gates of #${pr.number}: send: ${errorMessage(error)}`),
      );
  }

  private change(record: PrGateRecord, change: (r: PrGateRecord) => PrGateRecord): void {
    this.deps.records.update(record.projectId, record.number, change);
  }
}

/** Whether a completed item is a check run's card whose loop sends nothing more. */
function isCheckCard(payload: unknown): boolean {
  const item = (payload as { item?: { code?: string; data?: { outcome?: string } } }).item;
  return item?.code === CHECK_RUN_NOTICE && item.data?.outcome !== "continuing";
}
