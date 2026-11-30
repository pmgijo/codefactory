import { describe, expect, it } from "vitest";
import { FactoryItem, FactoryItemWorktree, FactorySetAside } from "../src";
import { ts } from "./fixtures";

/** What a reset of the work's worktree moved aside, until its agent is told. */
describe("the checkpoint a worktree reset moved the work's files to", () => {
  const aside = {
    ref: "refs/codefactory/checkpoints/s-build/4",
    commit: "c0ffee1",
    head: "abc1234",
    for: "review" as const,
    at: ts,
  };

  it("round-trips, for a review and for the gates", () => {
    for (const why of ["review", "gates"] as const) {
      const value = { ...aside, for: why };
      const parsed = FactorySetAside.parse(JSON.parse(JSON.stringify(value)));
      expect(parsed).toEqual(value);
      expect(FactoryItem.shape.setAside.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(value);
    }
  });

  it("names the ref that keeps the commits of a worktree that had diverged", () => {
    const commits = { ref: "refs/codefactory/set-aside/item-1/1", commit: "fff0000" };
    const value = { ...aside, for: "gates" as const, commits };
    expect(FactorySetAside.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    // One recorded before the field, or for a worktree with no commits of its own, has none.
    expect(FactorySetAside.parse(aside).commits).toBeUndefined();
    expect(FactorySetAside.safeParse({ ...aside, commits: { ref: "", commit: "x" } }).success).toBe(
      false,
    );
    expect(FactorySetAside.safeParse({ ...aside, commits: { ref: "r" } }).success).toBe(false);
  });

  it("is null on an item from before it, and needs its ref, commit and head", () => {
    expect(FactoryItem.shape.setAside.parse(undefined)).toBeNull();
    expect(FactoryItem.shape.setAside.parse(null)).toBeNull();
    for (const key of ["ref", "commit", "head", "for", "at"] as const) {
      const { [key]: _gone, ...rest } = aside;
      expect(FactorySetAside.safeParse(rest).success, key).toBe(false);
    }
    expect(FactorySetAside.safeParse({ ...aside, for: "integrator" }).success).toBe(false);
    expect(FactorySetAside.safeParse({ ...aside, ref: "" }).success).toBe(false);
  });
});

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
