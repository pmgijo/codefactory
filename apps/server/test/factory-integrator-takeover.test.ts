import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { FactoryPr } from "../src/services/factory/github-port";
import { gateRunId } from "../src/services/factory/pr-gates";
import { REVIEWER_SUPERSEDED, takeOverWorktree } from "../src/services/factory/work-worktree";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";

/**
 * An integrator takes over the work's worktree (§10.1, One worktree per piece of work). A
 * reviewer mid-turn there reviews a head that is about to change: it is stopped and let go, and
 * the integrator starts at once. A gate run on the head it replaces is cancelled; one on any
 * other head is waited for.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying } = factorySteps(() => env);

describe("an integrator needed while a reviewer is mid-turn", () => {
  it("stops the reviewer, records it as superseded, and starts in the work's worktree", async () => {
    env = createFactoryEnv();
    await enable();
    const { id, pr, builder } = await verifying("pending");
    const reviewer = item(id).reviewerSessionId as string;
    const worktree = env.repo.get(builder).worktreePath as string;
    expect(env.repo.get(reviewer)).toMatchObject({ status: "running", cwd: worktree });
    // What the runner is asked, in order, beside the sessions the factory stops.
    const order: string[] = [];
    env.runnerAnswers["workspace.reset"] = (command) => {
      order.push(`reset after ${env.stopped.length} stop`);
      const c = command as unknown as { cwd: string; ref: string; branch: string };
      expect(c).toMatchObject({ cwd: worktree, ref: pr.headSha, branch: pr.headBranch });
      return { head: c.ref, changed: false };
    };

    // The author's session is gone and the PR conflicts: an integrator is needed.
    env.factory.data.updateItem(id, (i) => ({ ...i, builderSessionId: "deleted-session" }));
    pr.mergeable = "conflicting";
    await tick();

    // The reviewer's turn was stopped before the worktree was touched, and it was let go.
    expect(env.stopped).toEqual([reviewer]);
    expect(order).toEqual(["reset after 1 stop"]);
    expect(item(id).reviewerSessionId).toBeNull();
    expect(item(id).nudges[`${REVIEWER_SUPERSEDED}${reviewer}`]).toBeDefined();
    expect([...item(id).earlierSessionIds, ...env.archived]).toContain(reviewer);
    // The integrator started at once, in that same worktree.
    const start = env.starts.at(-1);
    expect(start).toMatchObject({
      workKey: `factory:integrate:${pr.ref.number}`,
      workspace: { mode: "existing", path: worktree },
    });
    const integrator = item(id).builderSessionId as string;
    expect(integrator).not.toBe("deleted-session");
    expect(env.repo.get(integrator).cwd).toBe(worktree);
    expect(item(id)).toMatchObject({ stage: "verifying" });
    expect(item(id).nudges.rebase_1).toBeDefined();
  });

  it("leaves a reviewer between turns alone", async () => {
    env = createFactoryEnv();
    await enable();
    const { id, pr } = await verifying("pending");
    const reviewer = item(id).reviewerSessionId as string;
    await env.setStatus(reviewer, "idle");
    env.factory.data.updateItem(id, (i) => ({ ...i, builderSessionId: "deleted-session" }));
    pr.mergeable = "conflicting";
    await tick();
    expect(env.stopped).toEqual([]);
    expect(item(id).reviewerSessionId).toBe(reviewer);
    expect(env.starts.at(-1)?.workKey).toBe(`factory:integrate:${pr.ref.number}`);
  });
});

describe("an integrator needed while the work's gates are running", () => {
  const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };

  /**
   * A PR in verification whose gates are running on `head` in the work's worktree, held open
   * until `release`. `cancels` lists the gate runs the runner was asked to cancel.
   */
  async function gatesRunningOn(head: (pr: FakePr) => string) {
    env = createFactoryEnv();
    await enable();
    const { id, pr, builder } = await verifying("pending");
    await env.setStatus(item(id).reviewerSessionId as string, "idle");
    const on = head(pr);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cancels: string[] = [];
    let cancelled = false;
    env.runnerAnswers["git.branches"] = () => ({
      current: "work",
      defaultBranch: "main",
      branches: [{ name: "work", remote: false, commit: on, upstream: null }],
    });
    env.runnerAnswers["check.run"] = async () => {
      await held;
      return {
        exitCode: cancelled ? null : 0,
        timedOut: false,
        cancelled,
        durationMs: 900,
        output: "",
        truncated: false,
      };
    };
    env.runnerAnswers["check.cancel"] = (command) => {
      cancels.push((command as unknown as { sessionId: string }).sessionId);
      cancelled = true;
      return {};
    };
    const ctx = env.factory.ctx;
    ctx.gateRuns.start(ctx, env.project, item(id), env.repo.get(builder), on, [TESTS]);
    expect(ctx.gateRuns.headOf(id)).toBe(on);
    // The author's session is gone and the PR conflicts: an integrator is needed.
    env.factory.data.updateItem(id, (i) => ({ ...i, builderSessionId: "deleted-session" }));
    pr.mergeable = "conflicting";
    return { id, pr, cancels, release };
  }
  const integratorStarts = (pr: FakePr) =>
    env.starts.filter((s) => s.workKey === `factory:integrate:${pr.ref.number}`);

  it("cancels a run on the head it is about to replace, and starts", async () => {
    const { id, pr, cancels, release } = await gatesRunningOn((p) => p.headSha as string);
    await tick();
    expect(cancels).toEqual([gateRunId(id)]);
    expect(integratorStarts(pr)).toHaveLength(1);
    // The cancelled run records nothing on the item.
    release();
    await env.factory.ctx.gateRuns.idle();
    expect(item(id).gates ?? []).toEqual([]);
  });

  it("waits for a run on any other head, and cancels nothing", async () => {
    const { id, pr, cancels, release } = await gatesRunningOn(() => "another-head");
    const taken = await takeOverWorktree(
      env.factory.ctx,
      env.project,
      env.factory.data.loopOrNew(env.project.id),
      item(id),
      { headSha: pr.headSha, headBranch: pr.headBranch } as FactoryPr,
    );
    expect(taken).toEqual({ waiting: "waiting for the gates running in its worktree" });
    expect(cancels).toEqual([]);
    expect(env.factory.ctx.gateRuns.isRunning(id)).toBe(true);
    release();
    await env.factory.ctx.gateRuns.idle();
  });
});
