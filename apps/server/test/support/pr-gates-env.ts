import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type GithubPr,
  githubPrId,
  type ProjectCheck,
  type ProviderInfo,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import { PrGatesService, type PrPatches } from "../../src/services/pr-gates/service";
import { PrGateStore } from "../../src/services/pr-gates/store";
import type { RunnerPort } from "../../src/services/runner-port";
import { createGithubEnv, type GithubEnv } from "./github-env";

/**
 * `PrGatesService` over a real database (§9 Gates on a session's pull request), with a scripted
 * runner: `git.branches` says where the session's worktree is, and `check.run` answers from
 * `exits`. Pull requests arrive as the `pr.updated` events the GitHub sync writes.
 */
export interface PrGatesEnv {
  env: GithubEnv;
  gates: PrGatesService;
  records: PrGateStore;
  /** The commit the session's worktree is at. */
  worktreeAt: string;
  /** How each gate ends, by command (0 unless set). */
  exits: Record<string, number>;
  /** What the pull request changes, by head. */
  patches: Record<string, PrPatches>;
  /** Gate commands that fail on the default branch too. */
  onBase: string[];
  /** Sessions whose turn checks run or that have a message waiting. */
  busy: Set<string>;
  /** Called while a gate runs, after it started (to move the worktree under it). */
  duringCheck?: () => void;
  /** When set, a gate doesn't end before this does; cancelled meanwhile, it ends as cancelled. */
  hold?: Promise<void>;
  /** Every command the runner was sent, by name. */
  commands: string[];
  /** The heads the gates ran on, in order, one entry per gate run. */
  ran: Array<{ head: string; command: string }>;
  /** Messages CodeFactory sent, in order. */
  sent: Array<{ sessionId: string; text: string }>;
  /** The providers the runner offers (two that enforce read-only, unless a test changes them). */
  providers: ProviderInfo[];
  /** Providers that can't take new work now. */
  unrunnable: Set<string>;
  /** The default reviews CodeFactory started, in order. */
  reviews: Array<{
    of: string;
    sessionId: string;
    provider: string;
    auto?: boolean;
    prHead?: string;
  }>;
  /** Review sessions CodeFactory stopped. */
  stopped: string[];
  /** A session with its Checks switch on, linked to pull request `number`. */
  session: (number: number, patch?: Partial<Session>) => Session;
  /** GitHub reports the pull request (a new head, or a change of state); waits for the gates. */
  push: (number: number, head: string, patch?: Partial<GithubPr>) => Promise<GithubPr>;
  id: (number: number) => string;
  close: () => Promise<void>;
}

const TS = "2026-11-30T10:00:00.000Z";
const EMPTY_RUN = { timedOut: false, durationMs: 5, output: "", truncated: false };

export function createPrGatesEnv(checks: ProjectCheck[]): PrGatesEnv {
  const env = createGithubEnv();
  const project = env.githubProject;
  mkdirSync(join(project.path, ".codefactory"), { recursive: true });
  writeFileSync(join(project.path, ".codefactory", "project.json"), JSON.stringify({ checks }));
  const records = new PrGateStore(env.db.db, env.store);
  const p = {
    env,
    records,
    worktreeAt: "",
    exits: {},
    patches: {},
    onBase: [],
    busy: new Set<string>(),
    commands: [],
    ran: [],
    sent: [],
    providers: ["fake", "codex"].map((id) => ({
      id,
      displayName: id,
      models: [],
      capabilities: { readOnly: true },
    })) as unknown as ProviderInfo[],
    unrunnable: new Set<string>(),
    reviews: [],
    stopped: [],
  } as unknown as PrGatesEnv;
  const runner = {
    isConnected: () => true,
    request: async (command: { name: string; command?: string }) => {
      p.commands.push(command.name);
      if (command.name === "git.branches") {
        return {
          current: "work",
          defaultBranch: "main",
          branches: [{ name: "work", remote: false, commit: p.worktreeAt, upstream: null }],
        };
      }
      if (command.name === "check.run") {
        const name = command.command as string;
        p.ran.push({ head: p.worktreeAt, command: name });
        p.duringCheck?.();
        if (p.hold) {
          await p.hold;
          if (p.commands.includes("check.cancel")) {
            return { ...EMPTY_RUN, exitCode: null, cancelled: true };
          }
        }
        const exitCode = p.exits[name] ?? 0;
        const output = exitCode === 0 ? "ok" : `${name} found 1 problem`;
        return {
          exitCode,
          timedOut: false,
          cancelled: false,
          durationMs: 5,
          output,
          truncated: false,
        };
      }
      return {};
    },
  } as unknown as RunnerPort;
  p.gates = new PrGatesService({
    store: env.store,
    records,
    repo: env.repo,
    inbox: env.inbox,
    project: (id) => (id === project.id ? project : undefined),
    pr: (projectId, number) => env.service.data.pr(projectId, number),
    patches: async (_pr, head) => p.patches[head] ?? { files: [], complete: true },
    runnerOf: () => runner,
    onBase: async (_project, _session, failing) =>
      failing.map((g) => g.command).filter((c) => p.onBase.includes(c)),
    busy: (id) => p.busy.has(id),
    send: async (sessionId, input: UserInput) => {
      p.sent.push({ sessionId, text: input.text });
    },
    // A default review is a session of its own, read-only, running in the source's folder.
    review: {
      providers: () => p.providers,
      runnable: (provider) => !p.unrunnable.has(provider),
      review: async (sessionId, req, origin) => {
        const source = env.repo.get(sessionId);
        const review = env.addSession({
          status: "running",
          provider: req.provider,
          autonomy: "read_only",
          workKey: `review:${sessionId}`,
          cwd: source.cwd,
          worktreePath: null,
          branch: null,
          forkedFrom: { sessionId, checkpoint: null, kind: "review", inPlace: true, ...origin },
        });
        p.reviews.push({ of: sessionId, sessionId: review.id, provider: req.provider, ...origin });
        return { sessionId: review.id };
      },
      stop: async (sessionId) => {
        p.stopped.push(sessionId);
        env.repo.update(sessionId, (s) => ({ ...s, status: "stopped" }));
      },
    },
  });
  p.gates.start();
  // A person's merge asks the gates first, as the container wires it.
  env.service.setMergeGate((prId, req) => p.gates.checkMerge(prId, req));
  p.id = (number) => githubPrId(project.id, number);
  p.session = (number, patch = {}) =>
    env.addSession({
      status: "idle",
      checks: { commands: [], untilPass: true, maxRounds: 3 },
      pr: { number, url: `https://github.com/acme/widgets/pull/${number}`, state: "open" },
      ...patch,
    });
  p.push = async (number, head, patch = {}) => {
    const before = env.service.data.pr(project.id, number);
    const pr: GithubPr = {
      id: p.id(number),
      projectId: project.id,
      number,
      title: "Add the counter",
      state: "open",
      url: `https://github.com/acme/widgets/pull/${number}`,
      author: "octocat",
      headBranch: "codefactory/task-1",
      baseBranch: "main",
      checks: { state: "none", total: 0, passed: 0, failed: 0, pending: 0, checks: [] },
      reviewDecision: "none",
      reviews: [],
      mergeable: "mergeable",
      linkedIssues: [],
      commits: [],
      sessionId: null,
      createdAt: TS,
      updatedAt: TS,
      mergedAt: null,
      closedAt: null,
      ...before,
      headSha: head,
      ...patch,
    };
    env.store.append([
      { type: "pr.updated", sessionId: pr.sessionId, payload: { pr, changes: ["headSha"] } },
    ]);
    await p.gates.idle();
    return pr;
  };
  p.close = async () => {
    p.gates.stop();
    await p.gates.idle();
    await env.close();
  };
  return p;
}
