import { FactoryItem, gateTrail, type Investigation, SpecApproval } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { itemTrailInput } from "@/components/factory/item-trail";

/** A factory item as the gate trail reads it (§10.1): the adapter the gate rail is built on. */

const at = "2026-11-14T08:00:00.000Z";
const item = (patch: Partial<FactoryItem>): FactoryItem =>
  FactoryItem.parse({
    id: "item-1",
    projectId: "p-app",
    workKey: "issue:170",
    title: "Add CSV export",
    summary: "Export the tasks",
    source: "issue",
    area: null,
    acceptanceCriteria: [],
    score: null,
    stage: "building",
    type: "bug",
    issue: { number: 170, url: "https://github.com/acme/app/issues/170" },
    pr: null,
    builderSessionId: "s-build",
    builderProvider: "claude",
    reviewerSessionId: null,
    reviewerProvider: null,
    reviewerNote: null,
    review: null,
    checks: [],
    attempts: 0,
    reason: null,
    note: null,
    mergeSha: null,
    revertOf: null,
    triageRequestedAt: null,
    createdAt: at,
    updatedAt: at,
    mergedAt: null,
    finishedAt: null,
    ...patch,
  });
const found = (outcome: Investigation["outcome"]): Investigation => ({
  kind: "reproduction",
  outcome,
  summary: "x",
  details: null,
  testPath: null,
  at,
});
const pr = { number: 9, url: "https://github.com/acme/app/pull/9", state: "open" as const };
const marks = (i: FactoryItem, waits = false) =>
  gateTrail(itemTrailInput(i, null, waits)).map((s) => `${s.step}:${s.state}`);

describe("a factory item's gate trail (§10.1)", () => {
  it("puts a stopped item on the step its own fields say it reached", () => {
    // Not reproduced: it never left its first step.
    expect(marks(item({ stage: "rejected", investigation: found("not_reproduced") }))[1]).toBe(
      "reproduce:failed",
    );
    expect(marks(item({ stage: "failed" }))[1]).toBe("reproduce:failed");
    // Reproduced, no pull request yet: it stopped while building.
    expect(marks(item({ stage: "failed", investigation: found("reproduced") }))[2]).toBe(
      "implement:failed",
    );
    expect(marks(item({ stage: "failed", investigation: found("reproduced"), pr }))[4]).toBe(
      "review:failed",
    );
    // A reverted merge stopped after it merged.
    expect(marks(item({ stage: "reverted", pr: { ...pr, state: "merged" } })).at(-1)).toBe(
      "merge:failed",
    );
  });

  it("says who the merge waits on, and that a pending spec waits for a person", () => {
    const ready = item({ stage: "verifying", pr, checks: [] });
    const merge = (i: FactoryItem, waits = false) =>
      gateTrail(itemTrailInput(i, { step: "merge", activeSessionId: null }, waits)).at(-1);
    expect(merge(ready)).toMatchObject({ state: "working", worker: "nobody" });
    expect(merge(ready, true)).toMatchObject({ state: "waiting_person", worker: "person" });
    expect(merge(item({ stage: "escalated", pr }))).toMatchObject({ worker: "person" });
    const spec = item({
      type: "feature",
      investigation: { ...found("implement"), kind: "analysis" },
      specApproval: SpecApproval.parse({ state: "pending", requestedAt: at }),
    });
    expect(marks(spec)[1]).toBe("analyze:waiting_person");
  });

  it("reads the step and the active session from the status row when there is one", () => {
    const reviewing = item({ stage: "verifying", pr, reviewerSessionId: "s-review" });
    // From the item alone: the reviewer is the one at work while reviewing.
    const alone = gateTrail(itemTrailInput(reviewing, null, false));
    expect(alone.find((s) => s.current)).toMatchObject({ step: "review", sessionId: "s-review" });
    const row = { step: "implement" as const, activeSessionId: "s-integrate" };
    const listed = gateTrail(itemTrailInput(reviewing, row, false));
    expect(listed.find((s) => s.current)).toMatchObject({
      step: "implement",
      sessionId: "s-integrate",
    });
  });
});
