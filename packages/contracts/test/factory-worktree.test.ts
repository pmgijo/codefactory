import { describe, expect, it } from "vitest";
import { FactoryItem, FactoryItemWorktree } from "../src";
import { ts } from "./fixtures";

/** Who holds a factory item's one worktree (§10.1, One worktree per piece of work). */
describe("the holder of a factory item's worktree", () => {
  const worktree = { sessionId: "s-reviewer", since: ts };

  it("round-trips", () => {
    const parsed = FactoryItemWorktree.parse(worktree);
    expect(parsed).toEqual(worktree);
    expect(FactoryItemWorktree.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(worktree);
    expect(FactoryItem.shape.worktree.parse(JSON.parse(JSON.stringify(worktree)))).toEqual(
      worktree,
    );
  });

  it("is null on an item from before it, and on one whose builder holds the worktree", () => {
    expect(FactoryItem.shape.worktree.parse(undefined)).toBeNull();
    expect(FactoryItem.shape.worktree.parse(null)).toBeNull();
  });

  it("needs its session and when it was recorded, and carries no folder", () => {
    expect(FactoryItemWorktree.safeParse({ since: ts }).success).toBe(false);
    expect(FactoryItemWorktree.safeParse({ sessionId: "s1" }).success).toBe(false);
    expect(FactoryItemWorktree.safeParse({ sessionId: "", since: ts }).success).toBe(false);
    expect(FactoryItemWorktree.safeParse({ ...worktree, since: "yesterday" }).success).toBe(false);
    // The folder is read from the session, never kept on the item.
    expect(FactoryItemWorktree.parse({ ...worktree, path: "/tmp/wt" })).toEqual(worktree);
  });
});
