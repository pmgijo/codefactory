import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * A reviewer needs the work's worktree and cleanup removed it (§10.1, One worktree per piece of
 * work): the work's agent brings it back, once per head, and the reviewer starts there. No
 * second worktree is made for the same work. Still gone after that turn, the item fails.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, verifying } = factorySteps(() => env);

const reviewStarts = () => env.starts.filter((s) => s.workKey?.startsWith("factory:review:"));
const toBuilder = (builder: string) => env.messages.filter((m) => m.sessionId === builder);

/** A PR in verification with no reviewer, whose builder was archived and its worktree removed. */
async function worktreeRemoved() {
  env = createFactoryEnv();
  await enable();
  const { id, pr, builder } = await verifying("success");
  env.ranTurn(builder);
  const first = item(id).reviewerSessionId as string;
  const worktree = env.repo.get(builder).worktreePath as string;
  // The first reviewer is gone, and cleanup archived the builder while the item waited.
  const at = env.now().toISOString();
  env.repo.update(first, (s) => ({ ...s, status: "stopped", archivedAt: at }));
  env.repo.update(builder, (s) => ({
    ...s,
    status: "stopped",
    archivedAt: at,
    worktreeRemovedAt: at,
  }));
  env.factory.data.updateItem(id, (i) => ({ ...i, reviewerSessionId: null }));
  return { id, pr, builder, worktree, reviews: reviewStarts().length };
}

describe("a reviewer that needs a worktree cleanup removed", () => {
  it("waits for the builder to bring it back, then starts there", async () => {
    const { id, pr, builder, worktree, reviews } = await worktreeRemoved();
    await tick();
    // The builder is asked, once, and no reviewer starts anywhere meanwhile.
    expect(toBuilder(builder)).toHaveLength(1);
    expect(toBuilder(builder)[0]?.text).toMatch(/your worktree had been cleaned up/);
    expect(toBuilder(builder)[0]?.text).toMatch(/because the review runs there/);
    expect(item(id).note).toBe(
      "The builder's worktree was cleaned up: bringing it back for the review",
    );
    expect(reviewStarts()).toHaveLength(reviews);
    await tick();
    expect(toBuilder(builder)).toHaveLength(1);
    expect(reviewStarts()).toHaveLength(reviews);
    // Its turn ends with the worktree back: the reviewer starts in it.
    expect(env.repo.get(builder)).toMatchObject({ archivedAt: null, worktreeRemovedAt: null });
    await env.setStatus(builder, "idle");
    await tick();
    expect(reviewStarts()).toHaveLength(reviews + 1);
    expect(reviewStarts().at(-1)).toMatchObject({
      workKey: `factory:review:${pr.ref.number}`,
      workspace: { mode: "existing", path: worktree },
    });
    expect(item(id)).toMatchObject({ stage: "verifying", worktree: null });
  });

  it("fails the item, with no second worktree, when the worktree is still gone after that turn", async () => {
    const { id, builder, reviews } = await worktreeRemoved();
    await tick();
    expect(toBuilder(builder)).toHaveLength(1);
    // Its turn ends, but the worktree did not come back.
    const at = new Date(env.now().getTime() + 1000).toISOString();
    env.repo.update(builder, (s) => ({
      ...s,
      status: "idle",
      worktreeRemovedAt: at,
      updatedAt: at,
    }));
    await tick();
    expect(item(id).stage).toBe("failed");
    expect(item(id).reason).toMatch(/could not be brought back for the review/);
    expect(toBuilder(builder)).toHaveLength(1);
    expect(reviewStarts()).toHaveLength(reviews);
  });
});
