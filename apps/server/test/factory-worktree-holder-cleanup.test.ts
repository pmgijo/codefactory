import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { FactoryItem, Session } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { archiveFinished, sweepFailedSessions } from "../src/services/factory/cleanup";
import { FACTORY_STARTER } from "../src/services/factory/sessions";
import { sampleSession } from "./helpers";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The session that holds a work's one worktree (§10.1, One worktree per piece of work) may no
 * longer be the item's builder or reviewer: a PR agent that was let go, or the session that
 * created the worktree. Cleanup must not archive it while the item is in play, since that
 * removes the worktree from under the work. It goes with the item's sessions once it finishes.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, enable } = factorySteps(() => env);

const old = "2026-11-14T16:00:00.000Z";
const later = "2026-11-14T18:00:00.000Z";
const meta = { workspaceMode: "worktree", workspaceFallback: null, forced: null } as const;
const session = (id: string) => env.repo.get(id);

/** A factory session with a worktree of its own on disk. */
function factorySession(id: string, patch: Partial<Session>): string {
  const worktree = join(env.dir, "wt", id);
  mkdirSync(worktree, { recursive: true });
  env.repo.create(
    {
      ...sampleSession,
      id,
      projectId: env.project.id,
      role: "agent",
      startedBy: FACTORY_STARTER,
      status: "idle",
      cwd: worktree,
      worktreePath: worktree,
      createdAt: old,
      updatedAt: old,
      ...patch,
    },
    { ...meta, queuedBehind: [] },
  );
  return id;
}

/** The record that `sessionId` holds the item's worktree. */
const heldBy = (sessionId: string): Partial<FactoryItem> => ({
  nudges: { [`worktree_owner_${sessionId}`]: old },
});

/** An item in verification with these fields. */
function verifyingItem(patch: Partial<FactoryItem>): string {
  const created = env.factory.data.createItem({
    projectId: env.project.id,
    workKey: "issue:300",
    title: "Add a counter",
    summary: "Counts things",
    source: "issue",
    stage: "verifying",
  });
  env.factory.data.updateItem(created.id, (i) => ({ ...i, ...patch }), { touch: false });
  return created.id;
}

/** The loop's cleanup step, then the archives it queued. */
async function cleanUp() {
  archiveFinished(env.factory.ctx, env.project.id);
  await env.factory.archiver.idle();
}

describe("the session that holds a work's worktree", () => {
  it("is kept while the item is in play, and archived with it once it finishes", async () => {
    env = createFactoryEnv();
    enable();
    // A PR agent that never ran a turn was let go; no other session works in its worktree.
    const holder = factorySession("holder", { workKey: "issue:300" });
    const worktree = session(holder).worktreePath as string;
    const id = verifyingItem({ earlierSessionIds: [holder], ...heldBy(holder) });

    await cleanUp();
    await cleanUp();
    expect(env.archived).toEqual([]);
    expect(session(holder)).toMatchObject({ archivedAt: null, worktreeRemovedAt: null });
    expect(existsSync(worktree)).toBe(true);
    // Still an earlier session of the item: it is not forgotten, only kept for now.
    expect(item(id).earlierSessionIds).toEqual([holder]);

    // The item finishes: the holder is archived and the worktree removed.
    env.factory.data.updateItem(id, (i) => ({ ...i, stage: "merged", finishedAt: later }));
    await cleanUp();
    expect(env.archived).toEqual([holder]);
    expect(session(holder).worktreeRemovedAt).not.toBeNull();
    expect(existsSync(worktree)).toBe(false);
    expect(item(id).sessionsArchivedAt).not.toBeNull();
    await cleanUp();
    expect(item(id).earlierSessionIds).toEqual([]);
    expect(env.archived).toEqual([holder]);
  });

  it("is archived as any earlier session is when it holds no worktree for the item", async () => {
    env = createFactoryEnv();
    enable();
    const earlier = factorySession("earlier", { workKey: "issue:300" });
    const id = verifyingItem({ earlierSessionIds: [earlier] });
    await cleanUp();
    expect(env.archived).toEqual([earlier]);
    expect(item(id).earlierSessionIds).toEqual([]);
  });

  it("is archived last when the item finishes, after the sessions that worked in its worktree", async () => {
    env = createFactoryEnv();
    enable();
    const holder = factorySession("holder", { workKey: "issue:300" });
    const worktree = session(holder).worktreePath as string;
    const reviewer = factorySession("reviewer", {
      workKey: "factory:review:301",
      cwd: worktree,
      worktreePath: null,
      createdAt: later,
    });
    const id = verifyingItem({
      reviewerSessionId: reviewer,
      earlierSessionIds: [holder],
      ...heldBy(holder),
    });
    env.factory.data.updateItem(id, (i) => ({ ...i, stage: "merged", finishedAt: later }));
    await cleanUp();
    expect(env.archived).toEqual([reviewer, holder]);
  });

  it("is left by the one-time sweep of failed sessions while the item is in play", async () => {
    env = createFactoryEnv();
    enable();
    // The holder failed, and a later reviewer (in a folder of its own) is the item's current
    // session: without the record, the sweep takes the failed one as superseded.
    const holder = factorySession("holder", { workKey: "issue:300", status: "failed" });
    const superseded = factorySession("superseded", { workKey: "issue:300", status: "failed" });
    const reviewer = factorySession("reviewer", {
      workKey: "factory:review:301",
      createdAt: later,
    });
    const id = verifyingItem({
      reviewerSessionId: reviewer,
      sessionIds: [holder, superseded, reviewer],
      ...heldBy(holder),
    });
    const loop = env.factory.data.loopOrNew(env.project.id);
    expect(loop.failedSessionsSweptAt).toBeNull();
    sweepFailedSessions(env.factory.ctx, env.project.id, loop);
    await env.factory.archiver.idle();
    expect(env.archived).toEqual([superseded]);
    expect(session(holder).worktreeRemovedAt).toBeNull();
    expect(item(id).stage).toBe("verifying");
  });
});
