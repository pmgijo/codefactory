import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { ServiceError } from "../src/services/errors";
import { createPrGatesEnv, type PrGatesEnv } from "./support/pr-gates-env";

/**
 * The merge refusal (§9): a person's merge in CodeFactory is refused while the pull request's
 * gates are red or haven't finished, unless allowed with a reason that is recorded for the head.
 * The factory's own merge opts out. GitHub is the fake; the merge is `GithubService.mergePr`.
 */

let p: PrGatesEnv;
afterEach(async () => {
  await p?.close();
});

const HEAD = "sha-work-1";
const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };

/** A pull request GitHub knows (number 1, head `sha-work-1`), with a session gated on it. */
async function setup(
  checks: ProjectCheck[] = [TESTS],
  sessionPatch = {},
  /** Runs before the first sync, which starts the gates: the worktree, exits, holds. */
  before: (env: PrGatesEnv) => void = () => {},
) {
  p = createPrGatesEnv(checks);
  // By default the worktree is at the head and `pnpm test` fails there.
  p.worktreeAt = "sha-work-1";
  p.exits["pnpm test"] = 1;
  before(p);
  p.env.gh.addPr("work");
  const s = p.session(1, sessionPatch);
  p.env.service.start({ sync: false });
  await p.env.service.syncNow(p.env.githubProject.id);
  await p.gates.idle();
  return s;
}

const merge = (
  req: Parameters<PrGatesEnv["env"]["service"]["mergePr"]>[1] = { method: "squash" },
) => p.env.service.mergePr(p.id(1), req);
const mergeCalls = () => p.env.gh.requests.filter((r) => r.path.endsWith("/pulls/1/merge"));
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ServiceError);
  return error as ServiceError;
};
/** Waits until the gate is running (the env exists only once `setup` has begun). */
async function waitRunning() {
  for (let i = 0; i < 200; i++) {
    if (p?.gates.view(p.id(1)).standing.state === "running") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the gate never started running");
}
const mergeAllowances = () => p.gates.view(p.id(1)).record?.mergeAllowances ?? [];

describe("a person's merge while the gates are red", () => {
  it("is refused with gates_red, names what is red, and merges nothing", async () => {
    await setup();
    const error = await refusal(merge());
    expect(error).toMatchObject({ status: 409, code: "gates_red" });
    expect(error.message).toContain("pnpm test");
    expect(mergeCalls()).toHaveLength(0);
    expect(mergeAllowances()).toEqual([]);
  });

  it("goes through with a reason, which is recorded for the head before GitHub is asked", async () => {
    await setup();
    const merged = await merge({
      method: "squash",
      sha: HEAD,
      allowRedGates: { reason: "Fixed in #9" },
    });
    expect(merged).toEqual({ merged: true, sha: "merge-sha" });
    expect(mergeCalls()).toHaveLength(1);
    expect(mergeAllowances()).toMatchObject([
      { head: "sha-work-1", why: "red", by: "user", reason: "Fixed in #9" },
    ]);
    expect(mergeAllowances()[0]?.detail).toContain("pnpm test");
  });

  it("still passes when the gates passed, with nothing recorded", async () => {
    await setup([TESTS], {}, (env) => {
      env.exits["pnpm test"] = 0;
    });
    expect(p.gates.view(p.id(1)).standing.state).toBe("passed");
    expect(await merge()).toEqual({ merged: true, sha: "merge-sha" });
    expect(mergeAllowances()).toEqual([]);
  });

  it("is refused for a request that names another head than the one checked", async () => {
    await setup();
    const error = await refusal(
      merge({ method: "squash", sha: "older-head", allowRedGates: { reason: "Fixed in #9" } }),
    );
    expect(error).toMatchObject({ status: 409, code: "stale_head" });
    expect(mergeCalls()).toHaveLength(0);
    expect(mergeAllowances()).toEqual([]);
  });

  it("refuses an allowance that names no head with a 400, and records nothing", async () => {
    await setup();
    const error = await refusal(merge({ method: "squash", allowRedGates: { reason: "Known" } }));
    expect(error).toMatchObject({ status: 400, code: "allowance_needs_sha" });
    expect(mergeCalls()).toHaveLength(0);
    expect(mergeAllowances()).toEqual([]);
    // It says so even when nothing is red: an allowance without a head is never taken.
    await p.close();
    await setup([TESTS], {}, (env) => {
      env.exits["pnpm test"] = 0;
    });
    expect(p.gates.view(p.id(1)).standing.state).toBe("passed");
    const passed = await refusal(merge({ method: "squash", allowRedGates: { reason: "Known" } }));
    expect(passed.status).toBe(400);
    expect(mergeCalls()).toHaveLength(0);
  });

  it("refuses a merge for a head that moved, from a person who never saw the new one", async () => {
    await setup();
    // The inbox item showed head sha-work-1; the session then pushed and the new head failed.
    p.worktreeAt = "sha-work-2";
    await p.push(1, "sha-work-2");
    expect(p.gates.view(p.id(1)).standing).toMatchObject({ state: "failed", head: "sha-work-2" });
    const error = await refusal(
      merge({
        method: "squash",
        sha: HEAD,
        allowRedGates: { reason: "It was green when I looked" },
      }),
    );
    expect(error).toMatchObject({ status: 409, code: "stale_head" });
    expect(mergeCalls()).toHaveLength(0);
    // Nothing was recorded for either head: an allowance is for a head a person saw.
    expect(mergeAllowances()).toEqual([]);
  });

  it("is covered by an allowance for that head only: a new head needs its own", async () => {
    await setup();
    await merge({ method: "squash", sha: HEAD, allowRedGates: { reason: "Known" } });
    // The same head again (GitHub refused, say): the allowance stands, nothing is asked twice.
    await merge();
    expect(mergeCalls()).toHaveLength(2);
    // The head moves and fails: the old allowance doesn't cover it.
    p.worktreeAt = "sha-work-2";
    // The fake GitHub marked it merged by the merge above; reopen it for the new head.
    await p.push(1, "sha-work-2", { state: "open", mergedAt: null });
    expect(p.gates.view(p.id(1)).standing).toMatchObject({ state: "failed", head: "sha-work-2" });
    const error = await refusal(merge());
    expect(error.code).toBe("gates_red");
    expect(mergeAllowances().map((a) => a.head)).toEqual(["sha-work-1"]);
  });

  it("is red for a diff-rule finding nobody allowed", async () => {
    await setup([], {}, (env) => {
      env.patches["sha-work-1"] = {
        files: [
          {
            path: "src/a.ts",
            status: "modified",
            patch: "@@ -1,1 +1,2 @@\n export const a = 1;\n+// @ts-ignore",
            changes: 1,
          },
        ],
        complete: true,
      };
    });
    expect((await refusal(merge())).code).toBe("gates_red");
  });
});

describe("a person's merge while the gates haven't finished", () => {
  it("is refused with gates_unfinished while a turn or the commits are pending", async () => {
    // The worktree isn't at the head: the gates wait for its commits to be pushed.
    await setup([TESTS], {}, (env) => {
      env.worktreeAt = "elsewhere";
    });
    expect(p.gates.view(p.id(1)).standing.state).toBe("waiting");
    const error = await refusal(merge());
    expect(error).toMatchObject({ status: 409, code: "gates_unfinished" });
    expect(mergeCalls()).toHaveLength(0);
  });

  it("is refused while a gate runs, and goes through with a reason recorded as unfinished", async () => {
    let release: () => void = () => {};
    // The gate doesn't end until released, so the sync leaves it running.
    const syncing = setup([TESTS], {}, (env) => {
      env.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await waitRunning();
    expect(p.gates.view(p.id(1)).standing.state).toBe("running");
    expect((await refusal(merge())).code).toBe("gates_unfinished");
    await merge({ method: "squash", sha: HEAD, allowRedGates: { reason: "Urgent fix" } });
    expect(mergeAllowances()).toMatchObject([{ head: "sha-work-1", why: "unfinished" }]);
    release();
    await syncing;
  });

  it("is not covered by an allowance given for unfinished gates once the head fails", async () => {
    await setup([TESTS], {}, (env) => {
      env.worktreeAt = "elsewhere";
    });
    await merge({ method: "squash", sha: HEAD, allowRedGates: { reason: "Urgent" } });
    // The commits get pushed and the gates then run on that head and fail: the earlier choice,
    // made while they were unfinished, didn't see that.
    const session = p.env.repo.list({ role: "agent" })[0];
    p.env.repo.update(session?.id as string, (x) => ({
      ...x,
      updatedAt: "2026-11-30T11:00:00.000Z",
    }));
    p.worktreeAt = "sha-work-1";
    // The fake GitHub marked it merged by the merge above; reopen it for the pushed head.
    await p.push(1, "sha-work-1", { state: "open", mergedAt: null });
    expect(p.gates.view(p.id(1)).standing.state).toBe("failed");
    expect((await refusal(merge())).code).toBe("gates_red");
  });
});

describe("what is never refused", () => {
  it("a pull request whose session's Checks are off", async () => {
    await setup([TESTS], { checks: undefined });
    expect(p.gates.view(p.id(1)).standing.state).toBe("off");
    expect(await merge()).toEqual({ merged: true, sha: "merge-sha" });
  });

  it("a pull request no session gated, with no record", async () => {
    p = createPrGatesEnv([TESTS]);
    p.env.gh.addPr("other");
    p.env.service.start({ sync: false });
    await p.env.service.syncNow(p.env.githubProject.id);
    expect(await merge()).toEqual({ merged: true, sha: "merge-sha" });
  });

  it("the factory's own merge, which opts out with gatedBy and is held to its own gates", async () => {
    await setup();
    // The same pull request, red for a person's merge ...
    expect((await refusal(merge())).code).toBe("gates_red");
    // ... and merged by the factory without the check, as it was before.
    const merged = await p.env.service.mergePr(
      p.id(1),
      { method: "squash", commitTitle: "t" },
      { gatedBy: "factory" },
    );
    expect(merged).toEqual({ merged: true, sha: "merge-sha" });
    expect(mergeCalls()).toHaveLength(1);
    expect(mergeAllowances()).toEqual([]);
  });
});
