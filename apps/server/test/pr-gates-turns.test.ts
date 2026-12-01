import { type AgentEvent, agentEventToNewEvent, type ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { waitUntil } from "./support/harness";
import { createPrGatesEnv, type PrGatesEnv } from "./support/pr-gates-env";

/**
 * The gates of a session's pull request and the session's own turns (§9): they start once a
 * turn has ended, and a turn that starts in the worktree ends a run there.
 */

let p: PrGatesEnv;
afterEach(async () => {
  await p?.close();
});

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const T = "t-root";

const agent = (sessionId: string, ...events: AgentEvent[]) =>
  p.env.store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
const record = (number: number) => p.gates.view(p.id(number)).record;

describe("the gates of a session's pull request and its turns", () => {
  it("start once the session's turn has ended", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7, { status: "running" });
    p.worktreeAt = "head1";
    // The push arrives mid-turn: nothing runs yet.
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    agent(s.id, { type: "thread.started", thread: { id: T } });
    agent(s.id, { type: "turn.started", threadId: T, turnId: "u1" });
    p.env.repo.update(s.id, (x) => ({ ...x, status: "idle" }));
    agent(s.id, { type: "turn.completed", threadId: T, turnId: "u1" });
    p.env.repo.update(s.id, (x) => ({ ...x, status: "idle" }));
    await waitUntil(() => p.ran.length === 1);
    await p.gates.idle();
    expect(p.ran).toEqual([{ head: "head1", command: "pnpm test" }]);
    expect(record(7)?.gates).toMatchObject([{ head: "head1", status: "passed" }]);
  });

  it("are cancelled by a turn that starts in the worktree, and record nothing", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.worktreeAt = "head1";
    let release = () => {};
    p.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    p.env.store.append([
      {
        type: "pr.updated",
        sessionId: null,
        payload: { pr: await prAt("head1"), changes: ["headSha"] },
      },
    ]);
    await waitUntil(() => p.ran.length === 1);
    // The person sends a message: a turn starts while the gate is still running.
    agent(s.id, { type: "thread.started", thread: { id: T } });
    agent(s.id, { type: "turn.started", threadId: T, turnId: "u1" });
    await waitUntil(() => p.commands.includes("check.cancel"));
    release();
    await p.gates.runs.idle();
    expect(record(7)?.gates ?? []).toEqual([]);
    expect(p.sent).toEqual([]);
  });
});

/**
 * The pull request at `head`, synced once while its session counts as busy: the row exists and
 * no gate has run, so the test can send the event itself and not wait for the run to end.
 */
async function prAt(head: string) {
  for (const s of p.env.repo.list({ projectId: p.env.githubProject.id })) p.busy.add(s.id);
  const pr = await p.push(7, head);
  p.busy.clear();
  return pr;
}
