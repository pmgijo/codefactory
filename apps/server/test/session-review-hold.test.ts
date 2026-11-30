import { join } from "node:path";
import {
  agentEventToNewEvent,
  type ProviderInfo,
  type RunnerCommandName,
  type RunnerCommandOf,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { McpTokenStore } from "../src/mcp/tokens";
import { ServiceError } from "../src/services/errors";
import type { ProjectService } from "../src/services/projects/project-service";
import type { RunnerPort } from "../src/services/runner-port";
import { SessionLauncher } from "../src/services/sessions/launcher";
import { SessionLifecycle } from "../src/services/sessions/lifecycle";
import { Outbox } from "../src/services/sessions/outbox";
import { SessionService, type SessionServiceDeps } from "../src/services/sessions/session-service";
import { createGithubEnv, type GithubEnv } from "./support/github-env";
import { waitUntil } from "./support/harness";

/**
 * A review runs in the session's own folder, so the session waits (§9, The session waits): it
 * takes no turn while the review is at work, messages to it queue, and Cancel review sends
 * them at once. The server enforces it: nothing else keeps two agents out of one folder.
 */

const caps = { readOnly: true, steer: true, compact: true } as ProviderInfo["capabilities"];
const PROVIDERS: ProviderInfo[] = [
  { id: "claude", displayName: "Claude Code", capabilities: caps, models: [] },
  { id: "codex", displayName: "Codex", capabilities: caps, models: [] },
];

type Command = RunnerCommandOf<RunnerCommandName>;

let env: GithubEnv;
let calls: Command[];
let sessions: SessionService;
let lifecycle: SessionLifecycle;

const runner = {
  isConnected: () => true,
  runnerId: () => "r1",
  providers: () => PROVIDERS,
  mcpProxyUrl: () => null,
  waitForConnection: async () => true,
  request: (async (command: Command) => {
    calls.push(command);
    if (command.name === "checkpoint.list") return { checkpoints: [] };
    if (command.name === "workspace.prepare") {
      return { cwd: command.path ?? env.dir, branch: "codefactory/add-login", created: false };
    }
    if (command.name === "session.start") return { resumeToken: `${command.providerId}-new` };
    return {};
  }) as RunnerPort["request"],
} as unknown as RunnerPort;

beforeEach(() => {
  env = createGithubEnv();
  calls = [];
  const projects = { get: () => env.githubProject } as unknown as ProjectService;
  const launcher = new SessionLauncher({
    repo: env.repo,
    projects,
    runner,
    inbox: env.inbox,
    home: env.dir,
    worktreesDir: join(env.dir, "wt"),
    orchestratorDir: join(env.dir, "orchestrator"),
    tokens: { mint: () => "token" } as unknown as McpTokenStore,
  });
  sessions = new SessionService({
    repo: env.repo,
    projects,
    runner,
    inbox: env.inbox,
    launcher,
    outbox: new Outbox(env.db.db, env.store),
    questions: { respond: async () => false },
    tokens: { revokeSession: () => undefined },
    artifacts: {
      externalizeAttachments: (i: UserInput) => i,
      resolveAttachments: (i: UserInput) => i,
    },
  } as unknown as SessionServiceDeps);
  lifecycle = new SessionLifecycle({
    db: env.db.db,
    store: env.store,
    repo: env.repo,
    sessions,
    settings: { get: () => ({ sessions: {} }) } as never,
    utility: {} as never,
    tokens: { revokeSession: () => undefined } as never,
  });
  lifecycle.start();
});

afterEach(async () => {
  lifecycle.stop();
  await Promise.all(sessions.launching.values());
  await new Promise((resolve) => setImmediate(resolve));
  await env.close();
});

const user = (text: string): UserInput => ({ text, attachments: [] });
const sends = (id: string) =>
  calls.flatMap((c) => (c.name === "session.send" && c.sessionId === id ? [c.input.text] : []));
const code = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ServiceError ? error.code : String(error);
  }
  return null;
};

/** An idle session on its own branch with one finished turn. */
function source(): Session {
  const src = env.addSession({
    provider: "claude",
    title: "Add login",
    resumeToken: "claude-source",
    branch: "codefactory/add-login",
    rootThreadId: "t-root",
  });
  env.store.append([
    agentEventToNewEvent(src.id, { type: "thread.started", thread: { id: "t-root" } }),
    agentEventToNewEvent(src.id, { type: "turn.started", threadId: "t-root", turnId: "u1" }),
    agentEventToNewEvent(src.id, { type: "turn.completed", threadId: "t-root", turnId: "u1" }),
  ]);
  return env.repo.update(src.id, (s) => ({ ...s, status: "idle" }));
}

/** A review of `src` whose first turn is running. */
async function reviewing(src: Session) {
  const { sessionId } = await sessions.review(src.id, { provider: "codex" });
  await Promise.all(sessions.launching.values());
  expect(env.repo.get(sessionId)).toMatchObject({ status: "running", cwd: src.cwd });
  return sessionId;
}

describe("a session while a review runs in its folder", () => {
  it("takes no turn: a message to it is queued, from a person and from CodeFactory", async () => {
    const src = source();
    const review = await reviewing(src);
    expect(sessions.detail(src.id).review).toMatchObject({
      sessionId: review,
      provider: "codex",
      auto: false,
    });
    // A compaction is a turn too: refused while the review is at work.
    expect(await code(() => sessions.compact(src.id))).toBe("review_running");
    const sent = await sessions.send(src.id, { input: user("One more thing"), whenBusy: "queue" });
    expect(sent).toEqual({ status: "queued" });
    const own = { text: "CI failed", attachments: [], from: "codefactory" as const };
    await sessions.send(src.id, { input: own, whenBusy: "queue" }, "codefactory");
    expect(sends(src.id)).toEqual([]);
    expect(env.repo.get(src.id).status).toBe("idle");
    expect(sessions.detail(src.id).queuedMessages).toBe(2);
    // The queue isn't delivered either, however often it is tried.
    await sessions.flushOutbox(src.id);
    expect(sends(src.id)).toEqual([]);
    // A sender that can't wait is told why.
    const refused = () => sessions.send(src.id, { input: user("now"), whenBusy: "reject" });
    expect(await code(refused)).toBe("review_running");
  });

  it("gets its queued messages, in order, once the review's turn ends", async () => {
    const src = source();
    const review = await reviewing(src);
    await sessions.send(src.id, { input: user("first"), whenBusy: "queue" });
    await sessions.send(src.id, { input: user("second"), whenBusy: "queue" });
    env.repo.update(review, (s) => ({ ...s, status: "idle" }));
    await waitUntil(() => sends(src.id).length === 1);
    expect(sends(src.id)).toEqual(["first"]);
    expect(sessions.detail(src.id).review).toBeNull();
    // The second follows the first's turn, as any queued message does.
    env.repo.update(src.id, (s) => ({ ...s, status: "idle" }));
    await waitUntil(() => sends(src.id).length === 2);
    expect(sends(src.id)).toEqual(["first", "second"]);
  });

  it("is released by Cancel review, which stops the review and sends what queued up", async () => {
    const src = source();
    const review = await reviewing(src);
    await sessions.send(src.id, { input: user("Never mind, do this"), whenBusy: "queue" });
    expect(await sessions.cancelReview(src.id)).toEqual({ cancelled: 1 });
    expect(env.repo.get(review).status).toBe("stopped");
    expect(calls.some((c) => c.name === "session.stop" && c.sessionId === review)).toBe(true);
    await waitUntil(() => sends(src.id).length === 1);
    expect(sends(src.id)).toEqual(["Never mind, do this"]);
    expect(sessions.detail(src.id).review).toBeNull();
    // Nothing to cancel any more.
    expect(await sessions.cancelReview(src.id)).toEqual({ cancelled: 0 });
  });

  it("is released when the review fails or is stopped", async () => {
    const src = source();
    const review = await reviewing(src);
    await sessions.send(src.id, { input: user("carry on"), whenBusy: "queue" });
    env.repo.update(review, (s) => ({ ...s, status: "failed" }));
    await waitUntil(() => sends(src.id).length === 1);
    expect(sessions.detail(src.id).review).toBeNull();
  });

  it("is held from the moment the review is asked for, before it has opened", async () => {
    const src = source();
    const asked = sessions.review(src.id, { provider: "codex" });
    const { sessionId } = await asked;
    // Still starting: the runner hasn't opened it yet.
    expect(env.repo.get(sessionId).status).toBe("starting");
    expect(await sessions.send(src.id, { input: user("hello"), whenBusy: "queue" })).toEqual({
      status: "queued",
    });
    expect(sends(src.id)).toEqual([]);
  });

  it("gets one review at a time: a second is refused while the first holds it", async () => {
    const src = source();
    const first = await reviewing(src);
    expect(await code(() => sessions.review(src.id, { provider: "claude" }))).toBe(
      "review_running",
    );
    env.repo.update(first, (s) => ({ ...s, status: "idle" }));
    const second = await reviewing(src);
    expect(second).not.toBe(first);
  });
});

describe("a review in a session's folder", () => {
  it("takes no further turn while the session it reviews is working", async () => {
    const src = source();
    const review = await reviewing(src);
    env.repo.update(review, (s) => ({ ...s, status: "idle" }));
    // The session carries on, and someone asks the reviewer a follow-up meanwhile.
    await sessions.send(src.id, { input: user("fix the redirect"), whenBusy: "queue" });
    expect(env.repo.get(src.id).status).toBe("running");
    const asked = await sessions.send(review, { input: user("and the tests?"), whenBusy: "queue" });
    expect(asked).toEqual({ status: "queued" });
    expect(sends(review)).toEqual([]);
    // Once the session's turn ends, the reviewer's message is delivered, and the session waits.
    env.repo.update(src.id, (s) => ({ ...s, status: "idle" }));
    await waitUntil(() => sends(review).length === 1);
    expect(sessions.detail(src.id).review).toMatchObject({ sessionId: review });
  });

  it("is never taken for the session's own branch or pull request", async () => {
    const src = source();
    const review = await reviewing(src);
    expect(env.repo.get(review)).toMatchObject({ branch: null, worktreePath: null, pr: null });
    expect(env.repo.get(src.id)).toMatchObject({ branch: "codefactory/add-login" });
  });
});
