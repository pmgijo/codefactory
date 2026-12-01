import { checkTimeoutMs, type Project, type ProjectCheck } from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { RunnerPort } from "../runner-port";
import { runnerErrorCode } from "../runner-port";
import type { MainHead } from "./github-port";

/**
 * The default-branch guard (§10.1): whether a gate that failed in a builder's turn fails on the
 * default branch too, in which case it isn't the builder's to fix. Read lazily, once per project
 * and head of the default branch, with concurrent callers waiting for the one result.
 *
 * A gate that names a CI check takes that check's result on the head; otherwise the gate runs in
 * the guard's worktree, which the runner creates once and moves to each new head in place.
 */

/** Why the guard couldn't read the default branch, in words a person can act on. */
export type GuardUnavailable =
  | { kind: "setup_failed"; detail: string }
  | { kind: "setup_held"; detail: string }
  | { kind: "runner"; detail: string }
  | { kind: "sandboxed"; detail: string }
  | { kind: "github"; detail: string }
  /** The default branch kept moving while it was read; nothing is wrong, it is read again. */
  | { kind: "moved"; detail: string };

/** One gate's standing on the default branch's head. */
export type GateOnBase = "red" | "green";

export interface GuardRead {
  /** The head it was read on; null when the branch couldn't be read at all. */
  head: string | null;
  /** By gate command: red on the default branch, or green there. Absent: not known. */
  gates: Map<string, GateOnBase>;
  /** Set when some gate couldn't be read, and why. */
  unavailable: GuardUnavailable | null;
}

export interface GateGuardDeps {
  /** The home runner: the guard's worktree lives beside the session worktrees. */
  runner: RunnerPort;
  /** The default branch's head and its CI, read at most once per tick (`MainCiReads`). */
  mainHead: (projectId: string) => Promise<MainHead | null>;
  /** The project folder's own setup commands, which count as seen (`setup-gate.ts`). */
  seenSetups: (project: Project) => string[][];
  /** How long a named CI check may still be running before the worktree is used instead. */
  ciGraceMs: number;
  now: () => Date;
  /** Wait between reads of a CI check that still runs. */
  sleep: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

/** How often a CI check that still runs is read again. */
const CI_POLL_MS = 15_000;
/** How long the runner gets to create or move the worktree, setup included. */
const GUARD_PREPARE_MS = 30 * 60_000;
/** Added to a gate's own timeout before the server stops waiting for the runner. */
const RUNNER_MARGIN_MS = 60_000;

/** How often a gate is read again because the worktree ended up at another head than asked. */
const MAX_HEAD_RETRIES = 3;

/** What one use of the worktree gave: a standing at the head it was at, or why it gave none. */
type WorktreeReading = { head: string; standing: GateOnBase } | { unavailable: GuardUnavailable };

const readKey = (projectId: string, head: string, gate: ProjectCheck) =>
  `${projectId}\0${head}\0${gate.command}`;

/** The session id the guard's checks run under: one per project, so they never overlap. */
export function guardSessionId(projectId: string): string {
  return `guard:${projectId}`;
}

export class GateGuard {
  /** In-flight and finished reads, by project, head and gate. */
  private readonly reads = new Map<string, Promise<GateOnBase | GuardUnavailable>>();
  /** Projects with a read in flight, for the building step. */
  private readonly busy = new Map<string, number>();
  /** One use of the worktree at a time per project: a move, or the gates run in it. */
  private readonly worktree = new Map<string, Promise<unknown>>();
  /** The standing of each gate at the latest head it was read at, by project, head and gate. */
  private readonly known = new Map<string, GateOnBase>();

  constructor(private readonly deps: GateGuardDeps) {}

  /** Whether the guard is waiting or reading for this project now. */
  isReading(projectId: string): boolean {
    return (this.busy.get(projectId) ?? 0) > 0;
  }

  /**
   * Where `gates` stand on the default branch's head. Gates read before on the same head answer
   * from memory; two callers asking at once share one read.
   */
  async read(project: Project, gates: readonly ProjectCheck[]): Promise<GuardRead> {
    this.busy.set(project.id, (this.busy.get(project.id) ?? 0) + 1);
    try {
      // No GitHub to ask for the default branch's head: the runner's own fetch gives it.
      if (project.kind !== "github") return await this.readLocal(project, gates);
      const head = await this.deps.mainHead(project.id).catch(() => null);
      if (!head) {
        const unavailable = { kind: "github" as const, detail: "GitHub couldn't be read" };
        return { head: null, gates: new Map(), unavailable };
      }
      const result: GuardRead = { head: head.sha, gates: new Map(), unavailable: null };
      const answers = await Promise.all(
        gates.map((gate) => this.readGate(project, head.sha, gate)),
      );
      gates.forEach((gate, i) => {
        const answer = answers[i];
        if (answer === "red" || answer === "green") result.gates.set(gate.command, answer);
        else if (answer) result.unavailable ??= answer;
      });
      return result;
    } finally {
      const left = (this.busy.get(project.id) ?? 1) - 1;
      if (left > 0) this.busy.set(project.id, left);
      else this.busy.delete(project.id);
    }
  }

  /**
   * A project that isn't on GitHub: the guard's worktree is moved to the default branch's head as
   * the runner finds it (`origin/<branch>` after a fetch, else the local branch), and that is the
   * head read. A gate already read at that head isn't run again; there is no CI to ask. When the
   * head differs between two gates, the branch moved: nothing is wrong, it is read again next time.
   */
  private async readLocal(project: Project, gates: readonly ProjectCheck[]): Promise<GuardRead> {
    const result: GuardRead = { head: null, gates: new Map(), unavailable: null };
    // One fetch per read: the first prepare fetches, the later ones read the head it left. A
    // large repository is fetched once, not once per gate. If the first prepare didn't get as
    // far as a head (it failed), the next one fetches instead.
    let fetched = false;
    for (const gate of gates) {
      const taken = await this.useWorktree(
        project,
        gate,
        (head) =>
          this.reads.has(readKey(project.id, head, gate))
            ? this.known.get(readKey(project.id, head, gate))
            : undefined,
        !fetched,
      );
      if (!("unavailable" in taken)) fetched = true;
      if ("unavailable" in taken) {
        result.unavailable ??= taken.unavailable;
        continue;
      }
      if (result.head !== null && result.head !== taken.head) {
        result.unavailable ??= {
          kind: "moved",
          detail:
            "the default branch moved on while it was being checked; it is read again next time",
        };
        continue;
      }
      result.head = taken.head;
      this.remember(project.id, taken.head, gate, taken.standing);
      result.gates.set(gate.command, taken.standing);
    }
    return result;
  }

  /** One gate on one head: read once, then answered from memory. */
  private readGate(
    project: Project,
    head: string,
    gate: ProjectCheck,
  ): Promise<GateOnBase | GuardUnavailable> {
    const key = `${project.id}\0${head}\0${gate.command}`;
    let read = this.reads.get(key);
    if (!read) {
      read = this.readFresh(project, head, gate).then((answer) => {
        // What couldn't be read is asked again next time; a standing is kept for the head.
        if (answer !== "red" && answer !== "green") this.reads.delete(key);
        return answer;
      });
      this.reads.set(key, read);
      this.forgetOtherHeads(project.id, head);
    }
    return read;
  }

  /** A project's reads on earlier heads are of no more use. */
  private forgetOtherHeads(projectId: string, head: string): void {
    const keep = `${projectId}\0${head}\0`;
    for (const key of this.reads.keys()) {
      if (key.startsWith(`${projectId}\0`) && !key.startsWith(keep)) this.reads.delete(key);
    }
  }

  private async readFresh(
    project: Project,
    head: string,
    gate: ProjectCheck,
  ): Promise<GateOnBase | GuardUnavailable> {
    // A CI check that ran the same thing on this head settles it, and nothing runs locally.
    if (gate.ciCheck) {
      const ci = await this.ciStanding(project.id, head, gate.ciCheck);
      if (ci) return ci;
    }
    return this.inWorktree(project, head, gate);
  }

  /**
   * The named CI check on `head`: red when it failed there, green when it passed. While it still
   * runs it is read again, up to the CI grace period; null once that is over, when it never
   * reported, or when the default branch moved on meanwhile.
   */
  private async ciStanding(
    projectId: string,
    head: string,
    name: string,
  ): Promise<GateOnBase | null> {
    const deadline = this.deps.now().getTime() + this.deps.ciGraceMs;
    for (;;) {
      const read = await this.deps.mainHead(projectId).catch(() => null);
      if (!read || read.sha !== head) return null;
      if (read.failed.includes(name)) return "red";
      if (read.passed?.includes(name)) return "green";
      // CI finished without this check, or nothing reports there: it will never have a result.
      if (read.checks !== "pending") return null;
      if (this.deps.now().getTime() >= deadline) return null;
      await this.deps.sleep(CI_POLL_MS);
    }
  }

  /**
   * Run the gate in the guard's worktree for `head`. The worktree follows the default branch, so
   * it may end up at a newer head than the one asked for: that reading is kept under the head it
   * was taken at, and the gate is read again for `head`. The branch moving on every time is no
   * reading at all, so it gives up after a few tries.
   */
  private async inWorktree(
    project: Project,
    head: string,
    gate: ProjectCheck,
  ): Promise<GateOnBase | GuardUnavailable> {
    for (let tries = 0; tries < MAX_HEAD_RETRIES; tries++) {
      const taken = await this.useWorktree(project, gate);
      if ("unavailable" in taken) return taken.unavailable;
      if (taken.head === head) return taken.standing;
      // A reading of another head: of use to whoever asks about that head, not to this caller.
      this.remember(project.id, taken.head, gate, taken.standing);
      this.deps.log?.(`gate guard: ${project.id}: read ${taken.head}, asked for ${head}`);
      // The branch really moved: this caller's head is no longer the default branch's.
      const now = await this.deps.mainHead(project.id).catch(() => null);
      if (now && now.sha !== head) break;
    }
    return {
      kind: "moved",
      detail: "the default branch moved on while it was being checked; it is read again next time",
    };
  }

  /** Keep a reading under the head it was taken at, unless that head already has one. */
  private remember(projectId: string, head: string, gate: ProjectCheck, standing: GateOnBase) {
    const key = readKey(projectId, head, gate);
    if (!this.reads.has(key)) this.reads.set(key, Promise.resolve(standing));
    this.known.set(key, standing);
    // A newer head forgets the older head's readings.
    const keep = `${projectId}\0${head}\0`;
    for (const k of this.known.keys()) {
      if (k.startsWith(`${projectId}\0`) && !k.startsWith(keep)) this.known.delete(k);
    }
  }

  /**
   * One use of the worktree at a time per project: a move, then the gate run in it. With
   * `known`, a gate already read at the head the worktree moved to isn't run again.
   */
  private useWorktree(
    project: Project,
    gate: ProjectCheck,
    known?: (head: string) => GateOnBase | undefined,
    fetch = true,
  ): Promise<WorktreeReading> {
    const before = this.worktree.get(project.id) ?? Promise.resolve();
    const run = before.then(() => this.runInWorktree(project, gate, known, fetch));
    // The chain never breaks on a failed use.
    this.worktree.set(
      project.id,
      run.catch(() => undefined),
    );
    return run;
  }

  /** Move the worktree to the default branch's head and run the gate there. */
  private async runInWorktree(
    project: Project,
    gate: ProjectCheck,
    known?: (head: string) => GateOnBase | undefined,
    fetch = true,
  ): Promise<WorktreeReading> {
    const branch = project.kind === "github" ? project.github.defaultBranch : project.defaultBranch;
    try {
      const prepared = await this.deps.runner.request(
        {
          name: "workspace.guard",
          repoPath: project.path,
          projectSlug: project.slug,
          branch: branch ?? "main",
          seenSetups: this.deps.seenSetups(project),
          // Only a later gate of the same read leaves it out; every other prepare fetches.
          ...(fetch ? {} : { fetch: false }),
        },
        GUARD_PREPARE_MS,
      );
      if (prepared.heldSetup) {
        return {
          unavailable: {
            kind: "setup_held",
            detail:
              "the project's setup commands changed and nobody has reviewed them yet (see the Setup changes item in the inbox)",
          },
        };
      }
      const broken = prepared.setup?.find((s) => !s.ok);
      if (broken) {
        const tail = broken.outputTail ? `: ${broken.outputTail.slice(-300)}` : "";
        return {
          unavailable: {
            kind: "setup_failed",
            detail: `setup failed there (\`${broken.command}\`)${tail}`,
          },
        };
      }
      // Read at this head before: nothing runs again.
      const earlier = known?.(prepared.head);
      if (earlier) return { head: prepared.head, standing: earlier };
      const timeoutMs = checkTimeoutMs(gate);
      const result = await this.deps.runner.request(
        {
          name: "check.run",
          sessionId: guardSessionId(project.id),
          cwd: prepared.cwd,
          command: gate.command,
          timeoutMs,
          ...(project.agentCiEnv === false ? { ciEnv: false } : {}),
        },
        timeoutMs + RUNNER_MARGIN_MS,
      );
      if (result.cancelled) {
        return { unavailable: { kind: "runner", detail: "the check was cancelled" } };
      }
      // Failing, missing or timing out there: either way it isn't a builder's to fix.
      const standing = result.exitCode === 0 && !result.timedOut ? "green" : "red";
      // The head the worktree was actually at, which may be newer than the one asked about.
      return { head: prepared.head, standing };
    } catch (error) {
      const code = runnerErrorCode(error);
      const detail =
        code === "bad_request"
          ? "the runner is from an earlier version and can't prepare it: restart CodeFactory's runner"
          : code === "runner_unavailable" || code === "timeout"
            ? "the runner didn't answer"
            : errorMessage(error);
      return { unavailable: { kind: "runner", detail } };
    }
  }
}
