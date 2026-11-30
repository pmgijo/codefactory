import { describe, expect, it } from "vitest";
import { InboxItem, RunnerCommand } from "../src";

/**
 * What the "a gate fails on the default branch" item names (`InboxItem.redGates`), and the
 * guard's one fetch per read (`workspace.guard`'s `fetch`).
 */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const ts = "2026-11-30T10:00:00.000Z";
const item = {
  id: "inbox:factory-gate-red:p1",
  kind: "gate_guard",
  status: "open",
  title: "A gate fails on the default branch (app)",
  body: null,
  projectId: "p1",
  sessionId: null,
  threadId: null,
  itemId: null,
  requestId: null,
  issue: null,
  pr: null,
  automationRunId: null,
  createdAt: ts,
  updatedAt: ts,
  resolvedAt: null,
  resolution: null,
};

describe("the gates a default-branch item names", () => {
  it("round-trips with the gates and the head, and is absent on every other item", () => {
    const red = { commands: ["pnpm test", "pnpm lint"], head: "abc1234" };
    expect(roundTrip(InboxItem, { ...item, redGates: red }).redGates).toEqual(red);
    // An item stored before the field existed reads with none.
    expect(roundTrip(InboxItem, item).redGates).toBeUndefined();
    // The head can be unknown (the branch couldn't be read), the gates can't be none.
    expect(
      InboxItem.safeParse({ ...item, redGates: { commands: ["x"], head: null } }).success,
    ).toBe(true);
    expect(InboxItem.safeParse({ ...item, redGates: { commands: [], head: "a" } }).success).toBe(
      false,
    );
    expect(InboxItem.safeParse({ ...item, redGates: { commands: [""], head: "a" } }).success).toBe(
      false,
    );
  });
});

describe("the guard's fetch", () => {
  const guard = {
    name: "workspace.guard" as const,
    repoPath: "/code/app",
    projectSlug: "app",
    branch: "main",
  };

  it("is optional: a runner or a server from before it fetches every time", () => {
    expect(roundTrip(RunnerCommand, guard)).toEqual(guard);
    expect(roundTrip(RunnerCommand, { ...guard, fetch: false })).toEqual({
      ...guard,
      fetch: false,
    });
    expect(roundTrip(RunnerCommand, { ...guard, fetch: true })).toEqual({ ...guard, fetch: true });
    expect(RunnerCommand.safeParse({ ...guard, fetch: "no" }).success).toBe(false);
  });
});
