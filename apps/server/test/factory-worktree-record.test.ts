import type { FactoryItem } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { WORKTREE_STARTING } from "../src/services/factory/work-worktree";
import { FOLDER_WAIT_MS, upgradeWorktreeOwner } from "../src/services/factory/worktree-owner";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * `FactoryItem.worktree` (§10.1, One worktree per piece of work): the session that holds the
 * work's worktree when that is not its builder. It is recorded when that session starts, before
 * its folder is known; the folder is always read from the session.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, enable, verifying } = factorySteps(() => env);

const ts = "2026-11-14T16:00:00.000Z";
const reviewStarts = () => env.starts.filter((s) => s.workKey?.startsWith("factory:review:"));

/** A PR in verification with no worktree on disk: its author's session is gone. */
async function authorGone() {
  env = createFactoryEnv();
  await enable();
  const { id, pr } = await verifying("pending");
  env.factory.data.updateItem(id, (i) => ({
    ...i,
    builderSessionId: "deleted-session",
    reviewerSessionId: null,
  }));
  return { id, pr };
}

describe("the record of who holds a work's worktree", () => {
  it("is read once from the nudge an earlier version kept it in", async () => {
    env = createFactoryEnv();
    await enable();
    const { id } = await verifying("pending");
    // As saved by the version before the field.
    env.factory.data.updateItem(id, (i) => ({
      ...i,
      worktree: null,
      nudges: { ...i.nudges, "worktree_owner_s-old": ts },
    }));
    const read = item(id);
    expect(read.worktree).toEqual({ sessionId: "s-old", since: ts });
    expect(Object.keys(read.nudges).filter((k) => k.startsWith("worktree_owner_"))).toEqual([]);
    expect(read.nudges.verifying).toBeDefined();
    // Its next write saves it that way: the nudge is gone for good.
    const saved = env.factory.data.updateItem(id, (i) => ({ ...i, note: "moved" }));
    expect(saved.worktree).toEqual({ sessionId: "s-old", since: ts });
    expect(JSON.stringify(saved.nudges)).not.toContain("worktree_owner_");
    // A record already in the field wins over a nudge left beside it.
    const both = { ...saved, nudges: { "worktree_owner_s-other": ts } } as FactoryItem;
    expect(upgradeWorktreeOwner(both)).toMatchObject({ worktree: saved.worktree, nudges: {} });
    expect(upgradeWorktreeOwner(saved)).toBe(saved);
  });

  it("names the reviewer that creates the worktree, from its start", async () => {
    const { id } = await authorGone();
    await tick();
    const reviewer = item(id).reviewerSessionId as string;
    expect(reviewStarts().at(-1)?.workspace).toMatchObject({ mode: "worktree" });
    expect(item(id).worktree).toMatchObject({ sessionId: reviewer });
    expect(JSON.stringify(item(id).nudges)).not.toContain("worktree_owner_");
  });

  it("leaves the next agent starting in the folder of a reviewer let go before it was known", async () => {
    const { id } = await authorGone();
    await tick();
    const first = item(id).reviewerSessionId as string;
    // Its start is still in the background: the runner hasn't prepared its worktree yet.
    const folder = env.repo.get(first).worktreePath as string;
    env.repo.update(first, (s) => ({ ...s, cwd: env.project.path, worktreePath: null }));
    // Someone stops it: it is let go, with the record of the worktree it is creating kept.
    await env.setStatus(first, "stopped");
    await tick();
    expect(item(id).reviewerSessionId).toBeNull();
    expect(item(id).worktree).toMatchObject({ sessionId: first });
    // No fresh reviewer starts beside it, and cleanup leaves the session, while the folder is
    // still to come.
    const before = env.starts.length;
    await tick();
    await env.factory.archiver.idle();
    expect(env.starts).toHaveLength(before);
    expect(item(id).note).toBe(WORKTREE_STARTING);
    expect(env.archived).not.toContain(first);
    // The runner finishes preparing it: the folder is read from the session.
    env.repo.update(first, (s) => ({ ...s, worktreePath: folder }));
    await tick();
    expect(env.starts).toHaveLength(before + 1);
    expect(reviewStarts().at(-1)?.workspace).toEqual({ mode: "existing", path: folder });
    expect(item(id).reviewerSessionId).not.toBe(first);
    expect(item(id).worktree).toMatchObject({ sessionId: first });
  });

  it("stops for a person when the folder never comes, and makes no fresh worktree", async () => {
    const { id } = await authorGone();
    await tick();
    const first = item(id).reviewerSessionId as string;
    env.repo.update(first, (s) => ({ ...s, cwd: env.project.path, worktreePath: null }));
    await env.setStatus(first, "stopped");
    await tick();
    const before = env.starts.length;
    await tick();
    expect(env.starts).toHaveLength(before);
    expect(item(id).stage).toBe("verifying");
    later(FOLDER_WAIT_MS + 1000);
    await tick();
    await tick();
    // No reviewer starts, in a new worktree or anywhere: the item waits for a person.
    expect(env.starts).toHaveLength(before);
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(id).reason).toMatch(/worktree was never created.*had none after 10 minutes/);
    expect(env.inbox.find(`inbox:factory-stuck:${id}`)).toMatchObject({
      status: "open",
      notify: "needs_you",
    });
    expect(item(id).worktree).toMatchObject({ sessionId: first });
  });

  it("stops at once when the session that was to create it failed", async () => {
    const { id } = await authorGone();
    await tick();
    const first = item(id).reviewerSessionId as string;
    env.repo.update(first, (s) => ({ ...s, cwd: env.project.path, worktreePath: null }));
    await env.setStatus(first, "failed");
    const before = env.starts.length;
    for (let n = 0; n < 4 && item(id).stage === "verifying"; n++) await tick();
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(id).reason).toMatch(/worktree was never created.*failed before it had one/);
    expect(env.starts).toHaveLength(before);
  });

  it("still finds the folder once the holder is archived with its worktree kept", async () => {
    const { id } = await authorGone();
    await tick();
    const first = item(id).reviewerSessionId as string;
    const folder = env.repo.get(first).worktreePath as string;
    // Archived, but its worktree stayed on disk (an archive keeps one with uncommitted changes).
    env.repo.update(first, (s) => ({ ...s, status: "stopped", archivedAt: ts }));
    expect(env.repo.get(first).worktreeRemovedAt).toBeNull();
    for (let n = 0; n < 3 && item(id).reviewerSessionId === first; n++) await tick();
    for (let n = 0; n < 3 && !item(id).reviewerSessionId; n++) await tick();
    const fresh = item(id).reviewerSessionId as string;
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(first);
    expect(reviewStarts().at(-1)?.workspace).toEqual({ mode: "existing", path: folder });
    expect(item(id).worktree).toMatchObject({ sessionId: first });
  });

  it("is cleared when the work starts over from the queue", async () => {
    const { id } = await authorGone();
    await tick();
    expect(item(id).worktree).not.toBeNull();
    env.factory.data.updateItem(id, (i) => ({
      ...i,
      stage: "failed",
      failureKind: "checks",
      reason: "review: request_changes",
      finishedAt: ts,
    }));
    env.factory.retry(env.project.id, id, "rebuild");
    expect(item(id).worktree).toBeNull();
  });
});
