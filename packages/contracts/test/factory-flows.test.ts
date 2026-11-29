import { describe, expect, it } from "vitest";
import {
  FactoryItemStage,
  FLOWS,
  FlowStep,
  firstWorkStep,
  flowSteps,
  GateState,
  type GateTrailInput,
  gateTrail,
  type Investigation,
  type PipelineStep,
  pipelineStep,
  WorkerRole,
  WorkType,
} from "../src";
import { ts } from "./fixtures";

/** The flows as data, and the gate trail every view reads (§10.1). */

const work = (patch: Partial<GateTrailInput>): GateTrailInput => ({
  type: "feature",
  step: "implement",
  pr: null,
  builderSessionId: "s-build",
  reviewerSessionId: null,
  activeSessionId: "s-build",
  ...patch,
});
const marks = (patch: Partial<GateTrailInput>) =>
  gateTrail(work(patch)).map((s) => `${s.step}:${s.state}`);
const at = (patch: Partial<GateTrailInput>, step: PipelineStep) => {
  const found = gateTrail(work(patch)).find((s) => s.step === step);
  if (!found) throw new Error(`no ${step} step`);
  return found;
};

describe("the flows (§10.1)", () => {
  it("lists today's steps of each flow, in order", () => {
    const ids = (type: WorkType) => flowSteps(type).map((s) => s.id);
    expect(ids("bug")).toEqual(["intake", "reproduce", "implement", "review", "merge"]);
    expect(ids("feature")).toEqual(["intake", "analyze", "implement", "review", "merge"]);
    expect(ids("docs")).toEqual(["intake", "implement", "review", "merge"]);
    // Work from before the flows had no type: it runs as a feature.
    expect(flowSteps(null)).toBe(FLOWS.feature);
    expect(WorkType.options.map(firstWorkStep)).toEqual(["reproduce", "analyze", "implement"]);
  });

  it("round-trips a flow's steps, the gate states and the worker roles", () => {
    for (const type of WorkType.options)
      for (const step of FLOWS[type])
        expect(FlowStep.parse(JSON.parse(JSON.stringify(step)))).toEqual(step);
    expect(FlowStep.safeParse({ id: "ship", worker: "builder", gate: "x" }).success).toBe(false);
    expect(FlowStep.safeParse({ id: "merge", worker: "robot", gate: "x" }).success).toBe(false);
    expect(FlowStep.safeParse({ id: "merge", worker: "nobody", gate: "" }).success).toBe(false);
    expect(GateState.options).toEqual([
      "locked",
      "working",
      "checking",
      "waiting_person",
      "passed",
      "passed_assumed",
      "failed",
      "skipped",
      "off",
    ]);
    for (const state of GateState.options)
      expect(GateState.parse(JSON.parse(JSON.stringify(state)))).toBe(state);
    expect(GateState.safeParse("done").success).toBe(false);
    expect(WorkerRole.safeParse("person").success).toBe(true);
  });

  it("keeps `pipelineStep` on a step of the type's flow, or off the flow", () => {
    const off: PipelineStep[] = ["ignored", "queued", "done", "stopped"];
    const found: Investigation = {
      kind: "analysis",
      outcome: "implement",
      summary: "Missing",
      details: null,
      testPath: null,
      at: ts,
    };
    const checks = [[], [{ state: "pending" }], [{ state: "fail" }], [{ state: "pass" }]];
    const specs = [
      null,
      { state: "pending" },
      { state: "changes_requested" },
      { state: "approved" },
    ];
    // Only a feature carries a spec (`FactoryItem.specApproval`).
    for (const stage of FactoryItemStage.options)
      for (const type of [...WorkType.options, null])
        for (const investigation of [null, found])
          for (const c of checks)
            for (const specApproval of type === "feature" ? specs : [null]) {
              const step = pipelineStep({
                stage,
                type,
                investigation,
                checks: c,
                review: null,
                specApproval,
              });
              const allowed = [...flowSteps(type).map((s) => s.id), ...off];
              expect(allowed, `${stage} ${type}`).toContain(step);
            }
  });
});

describe("the gate trail (§10.1)", () => {
  it("marks every position of every flow: passed before, working at, locked after", () => {
    for (const type of WorkType.options) {
      const steps = flowSteps(type).map((s) => s.id);
      steps.forEach((step, i) => {
        const trail = gateTrail(work({ type, step }));
        expect(trail.map((s) => s.step)).toEqual(steps);
        expect(trail.map((s) => s.state)).toEqual(
          steps.map((_, j) => (j < i ? "passed" : j === i ? "working" : "locked")),
        );
        expect(trail.map((s) => s.current)).toEqual(steps.map((_, j) => j === i));
      });
    }
  });

  it("keeps a queued item locked on its first working step, waiting for a free agent", () => {
    for (const type of WorkType.options) {
      const trail = gateTrail(work({ type, step: "queued", activeSessionId: null }));
      expect(trail[0]).toMatchObject({ step: "intake", state: "passed" });
      expect(trail[1]).toMatchObject({
        step: firstWorkStep(type),
        state: "locked",
        current: true,
        detail: "Waiting for a free agent",
      });
      expect(trail.slice(2).every((s) => s.state === "locked" && !s.current)).toBe(true);
    }
  });

  it("waits on a person at Analyze while the spec is pending approval", () => {
    expect(marks({ step: "analyze", approvalPending: true })).toEqual([
      "intake:passed",
      "analyze:waiting_person",
      "implement:locked",
      "review:locked",
      "merge:locked",
    ]);
    // The flag means nothing once the work has moved on.
    expect(at({ step: "implement", approvalPending: true }, "analyze").state).toBe("passed");
  });

  it("waits on a person at Merge when escalated or yours to merge, and names you as its worker", () => {
    const merge = at({ step: "merge", mergeWaitsOnPerson: true }, "merge");
    expect(merge).toMatchObject({ state: "waiting_person", worker: "person", current: true });
    // Normally nobody works on the merge.
    expect(at({ step: "merge" }, "merge")).toMatchObject({ state: "working", worker: "nobody" });
    expect(at({ step: "review", mergeWaitsOnPerson: true }, "merge").worker).toBe("nobody");
  });

  it("keeps Merge working while CI is watched, and passes every step of merged work", () => {
    const watching = at({ step: "merge", watching: true, mergeWaitsOnPerson: true }, "merge");
    expect(watching).toMatchObject({
      state: "working",
      worker: "nobody",
      detail: "Merged; watching CI on the default branch",
    });
    for (const type of WorkType.options) {
      const done = gateTrail(work({ type, step: "done", pr: { state: "merged" } }));
      expect(done.every((s) => s.state === "passed" && !s.current)).toBe(true);
    }
  });

  it("fails the step stopped work stopped at, read from what it has", () => {
    // Nothing done yet: the flow's first step after Intake.
    expect(marks({ type: "bug", step: "stopped" })[1]).toBe("reproduce:failed");
    expect(marks({ type: "feature", step: "stopped" })[1]).toBe("analyze:failed");
    expect(marks({ type: "docs", step: "stopped" })[1]).toBe("implement:failed");
    // Its first step cleared: Implement.
    for (const type of WorkType.options)
      expect(marks({ type, step: "stopped", prepared: true })).toContain("implement:failed");
    // It has a pull request: Review, whatever else it has.
    for (const state of ["open", "draft", "closed"] as const)
      expect(marks({ type: "bug", step: "stopped", prepared: true, pr: { state } })).toEqual([
        "intake:passed",
        "reproduce:passed",
        "implement:passed",
        "review:failed",
        "merge:locked",
      ]);
    // Its pull request merged (a revert): Merge.
    expect(marks({ step: "stopped", pr: { state: "merged" } }).at(-1)).toBe("merge:failed");
    // Exactly one step failed, and none is current.
    for (const type of WorkType.options) {
      const trail = gateTrail(work({ type, step: "stopped" }));
      expect(trail.filter((s) => s.state === "failed")).toHaveLength(1);
      expect(trail.some((s) => s.current)).toBe(false);
    }
  });

  it("locks every step of work that was never taken on", () => {
    expect(marks({ step: "ignored" }).every((m) => m.endsWith(":locked"))).toBe(true);
  });

  it("names each step's session: the builder's, the reviewer's, the active one where it is", () => {
    const sessions = { builderSessionId: "b", reviewerSessionId: "r", activeSessionId: "r" };
    const trail = gateTrail(work({ type: "bug", step: "review", ...sessions }));
    expect(trail.map((s) => s.sessionId)).toEqual([null, "b", "b", "r", null]);
    // Another session stands in for the builder on the current step (an integrator).
    const standIn = at({ step: "implement", ...sessions, activeSessionId: "i" }, "implement");
    expect(standIn.sessionId).toBe("i");
    // A docs change has no agent review, unless it got a reviewer after all.
    expect(at({ type: "docs", step: "review" }, "review")).toMatchObject({
      worker: "nobody",
      sessionId: null,
    });
    expect(at({ type: "docs", step: "review", ...sessions }, "review").worker).toBe("reviewer");
  });

  it("links no session on a step that hasn't started", () => {
    const sessions = { builderSessionId: "b", reviewerSessionId: "r", activeSessionId: "b" };
    // At Reproduce: Create fix and Review haven't started, whoever will do them.
    const early = gateTrail(work({ type: "bug", step: "reproduce", ...sessions }));
    expect(early.map((s) => s.sessionId)).toEqual([null, "b", null, null, null]);
    // Queued: nobody has it yet, even with a builder from an earlier attempt on record.
    const queued = gateTrail(work({ type: "bug", step: "queued", ...sessions }));
    expect(queued.every((s) => s.sessionId === null)).toBe(true);
    // Stopped at Review: the steps before it, and the one it stopped at, keep their sessions.
    const stopped = gateTrail(work({ step: "stopped", pr: { state: "open" }, ...sessions }));
    expect(stopped.map((s) => s.sessionId)).toEqual([null, "b", "b", "r", null]);
  });

  it("opens the session at work on Review before the reviewer's id is known", () => {
    const active = { builderSessionId: "b", reviewerSessionId: null, activeSessionId: "a" };
    expect(at({ type: "bug", step: "review", ...active }, "review").sessionId).toBe("a");
    // Only while it is reviewed: a review that passed without a reviewer on record links none.
    expect(at({ type: "bug", step: "merge", ...active }, "review").sessionId).toBeNull();
    // A docs change's checks have no worker, so the session at work isn't shown as one.
    expect(at({ type: "docs", step: "review", ...active }, "review")).toMatchObject({
      worker: "nobody",
      sessionId: null,
    });
  });

  it("fails a reverted item at Merge and says it was reverted", () => {
    for (const pr of [{ state: "merged" as const }, null]) {
      const trail = gateTrail(work({ step: "stopped", reverted: true, pr }));
      expect(trail.at(-1)).toMatchObject({ step: "merge", state: "failed", detail: "Reverted" });
      expect(trail.slice(0, -1).every((s) => s.state === "passed")).toBe(true);
    }
    // Any other stop still says where it stopped.
    expect(at({ step: "stopped" }, "analyze").detail).toBe("Stopped here");
  });

  it("never returns the states of gates that don't exist yet", () => {
    const seen = new Set<string>();
    const offFlow: PipelineStep[] = ["queued", "ignored", "done", "stopped"];
    for (const type of WorkType.options)
      for (const step of [...flowSteps(type).map((s) => s.id), ...offFlow])
        for (const flag of [false, true])
          for (const s of gateTrail(
            work({ type, step, approvalPending: flag, mergeWaitsOnPerson: flag, watching: flag }),
          ))
            seen.add(s.state);
    expect([...seen].sort()).toEqual(["failed", "locked", "passed", "waiting_person", "working"]);
  });
});
