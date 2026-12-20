import { describe, expect, it } from "vitest";
import {
  DIFF_RULES_ONLY,
  FactoryItemStage,
  FLOWS,
  FlowStep,
  firstWorkStep,
  flowSteps,
  GateState,
  GatesStanding,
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

describe("a session's own flow (§16.4)", () => {
  const session = (patch: Partial<GateTrailInput>): GateTrailInput => ({
    type: "session",
    step: "implement",
    pr: null,
    builderSessionId: "s-1",
    reviewerSessionId: null,
    activeSessionId: "s-1",
    ...patch,
  });
  const states = (patch: Partial<GateTrailInput>) =>
    gateTrail(session(patch)).map((s) => `${s.step}:${s.state}`);

  it("is Clarify, Implement, Gates, Review and Merge, with the session as its agent and no Intake", () => {
    expect(flowSteps("session").map((s) => s.id)).toEqual([
      "clarify",
      "implement",
      "gates",
      "review",
      "merge",
    ]);
    expect(flowSteps("session").map((s) => s.worker)).toEqual([
      "agent",
      "agent",
      "nobody",
      "reviewer",
      "person",
    ]);
    for (const step of flowSteps("session"))
      expect(FlowStep.parse(JSON.parse(JSON.stringify(step)))).toEqual(step);
    expect(WorkerRole.safeParse("agent").success).toBe(true);
    // The factory's flows are as they were.
    expect(flowSteps("bug").map((s) => s.id)).toContain("intake");
  });

  it("walks a session's work from its first turn to its merge", () => {
    expect(states({ step: "implement" })).toEqual([
      "implement:working",
      "gates:locked",
      "review:locked",
      "merge:locked",
    ]);
    const pr = { state: "open" as const };
    expect(states({ step: "review", pr, gates: "passed" })).toEqual([
      "implement:passed",
      "gates:passed",
      "review:working",
      "merge:locked",
    ]);
    expect(states({ step: "merge", pr, gates: "passed", mergeWaitsOnPerson: true })).toEqual([
      "implement:passed",
      "gates:passed",
      "review:passed",
      "merge:waiting_person",
    ]);
    // The session itself works at Implement; nobody works on the gates.
    const trail = gateTrail(session({ step: "implement" }));
    expect(trail[0]).toMatchObject({ worker: "agent", sessionId: "s-1", current: true });
    expect(trail[1]).toMatchObject({ worker: "nobody", sessionId: null });
  });

  it("shows gates that are off as Off from the start, never as missing", () => {
    const off = gateTrail(
      session({ step: "implement", gates: "off", gatesEarly: true, gatesDetail: "Checks are off" }),
    );
    expect(off.map((s) => `${s.step}:${s.state}`)).toEqual([
      "implement:working",
      "gates:off",
      "review:locked",
      "merge:locked",
    ]);
    expect(off[1]?.detail).toBe("Checks are off");
    // Without the early flag a standing only shows once the work has reached the step.
    expect(states({ step: "implement", gates: "off" })[1]).toBe("gates:locked");
    // Off keeps a line of its own when nobody said more, and says so after the work moved on.
    const later = gateTrail(
      session({ step: "review", pr: { state: "open" }, gates: "off", gatesEarly: true }),
    );
    expect(later[1]).toMatchObject({
      state: "off",
      detail: "Switched off: nothing checked this work",
    });
  });

  it("shows the review as skipped when nobody reviews, once the work is past it", () => {
    const pr = { state: "open" as const };
    const skipped = states({ step: "merge", pr, gates: "passed", reviewSkipped: true });
    expect(skipped).toEqual([
      "implement:passed",
      "gates:passed",
      "review:skipped",
      "merge:working",
    ]);
    const trail = gateTrail(session({ step: "merge", pr, gates: "passed", reviewSkipped: true }));
    expect(trail[2]?.detail).toBe("No review was asked for");
    // Before the work reaches it the review is locked as ever, and a review that happened passes.
    expect(states({ step: "implement", reviewSkipped: true })[2]).toBe("review:locked");
    expect(states({ step: "merge", pr, gates: "passed" })[2]).toBe("review:passed");
  });

  it("puts in the gates' own words what they wait for or why they failed", () => {
    const pr = { state: "open" as const };
    const waiting = gateTrail(
      session({
        step: "review",
        pr,
        gates: "checking",
        gatesDetail: "Its commits have to be pushed before the gates run",
      }),
    );
    expect(waiting[1]).toMatchObject({
      state: "checking",
      detail: "Its commits have to be pushed before the gates run",
    });
    // A passed gate keeps its standard line, whatever else was said.
    const passed = gateTrail(session({ step: "review", pr, gates: "passed", gatesDetail: "x" }));
    expect(passed[1]?.detail).toBeNull();
  });
});

describe("the flows (§10.1)", () => {
  it("lists today's steps of each flow, in order", () => {
    const ids = (type: WorkType) => flowSteps(type).map((s) => s.id);
    expect(ids("bug")).toEqual(["intake", "reproduce", "implement", "gates", "review", "merge"]);
    expect(ids("feature")).toEqual([
      "intake",
      "analyze",
      "clarify",
      "plan",
      "implement",
      "gates",
      "review",
      "accept",
      "merge",
    ]);
    expect(ids("docs")).toEqual(["intake", "implement", "gates", "review", "merge"]);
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
      "clarify:locked",
      "plan:locked",
      "implement:locked",
      "gates:locked",
      "review:locked",
      "accept:locked",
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
        "gates:passed",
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

  it("says on the step stopped work stopped at why it stopped, when that is known", () => {
    const failed = (input: Partial<GateTrailInput>) =>
      gateTrail(work({ type: "bug", step: "stopped", ...input })).find((s) => s.state === "failed");
    expect(failed({})?.detail).toBe("Stopped here");
    const reason =
      "The builder session failed without a pull request: Claude Code is not signed in";
    expect(failed({ stoppedReason: reason })).toMatchObject({ step: "reproduce", detail: reason });
    expect(failed({ stoppedReason: reason, reverted: true })?.detail).toBe("Reverted");
  });

  it("locks every step of work that was never taken on", () => {
    expect(marks({ step: "ignored" }).every((m) => m.endsWith(":locked"))).toBe(true);
  });

  it("names each step's session: the builder's, the reviewer's, the active one where it is", () => {
    const sessions = { builderSessionId: "b", reviewerSessionId: "r", activeSessionId: "r" };
    const trail = gateTrail(work({ type: "bug", step: "review", ...sessions }));
    expect(trail.map((s) => s.sessionId)).toEqual([null, "b", "b", null, "r", null]);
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
    expect(early.map((s) => s.sessionId)).toEqual([null, "b", null, null, null, null]);
    // Queued: nobody has it yet, even with a builder from an earlier attempt on record.
    const queued = gateTrail(work({ type: "bug", step: "queued", ...sessions }));
    expect(queued.every((s) => s.sessionId === null)).toBe(true);
    // Stopped at Review: the steps before it, and the one it stopped at, keep their sessions.
    const stopped = gateTrail(work({ step: "stopped", pr: { state: "open" }, ...sessions }));
    expect(stopped.map((s) => s.sessionId)).toEqual([
      null,
      "b",
      null,
      "b",
      "b",
      null,
      "r",
      null,
      null,
    ]);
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
    const offFlow: PipelineStep[] = ["queued", "ignored", "done", "stopped"];
    const states = (gates: GatesStanding[]) => {
      const seen = new Set<string>();
      const other = new Set<string>();
      for (const type of WorkType.options)
        for (const step of [...flowSteps(type).map((s) => s.id), ...offFlow])
          for (const flag of [false, true])
            for (const standing of gates.length > 0 ? gates : [undefined])
              for (const s of gateTrail(
                work({
                  type,
                  step,
                  approvalPending: flag,
                  mergeWaitsOnPerson: flag,
                  watching: flag,
                  pr: flag ? { state: "open" } : null,
                  gates: standing,
                }),
              )) {
                seen.add(s.state);
                if (s.step !== "gates") other.add(s.state);
              }
      return { seen: [...seen].sort(), other: [...other].sort() };
    };
    const plain = ["failed", "locked", "passed", "waiting_person", "working"];
    // With nothing known about the gates, the trail is as before they existed.
    expect(states([]).seen).toEqual(plain);
    // The gates' own standing adds Checking, Skipped and Off, on the Gates step only.
    const withGates = states([...GatesStanding.options]);
    expect(withGates.seen).toEqual([...plain, "checking", "off", "skipped"].sort());
    expect(withGates.other).toEqual(plain);
  });

  it("shows where the pull request gates stand on the Gates step", () => {
    const pr = { state: "open" as const };
    // They run before the review: the work is at Gates though its pipeline step says Review.
    const checking = gateTrail(work({ type: "bug", step: "review", pr, gates: "checking" }));
    expect(checking.map((s) => `${s.step}:${s.state}`)).toEqual([
      "intake:passed",
      "reproduce:passed",
      "implement:passed",
      "gates:checking",
      "review:locked",
      "merge:locked",
    ]);
    expect(checking.find((s) => s.current)).toMatchObject({
      step: "gates",
      worker: "nobody",
      sessionId: null,
      detail: "Running the pull request gates",
    });
    expect(at({ step: "review", pr, gates: "failed" }, "gates")).toMatchObject({
      state: "failed",
      current: true,
      detail: "The pull request gates failed",
    });
    expect(at({ step: "review", pr, gates: "failed" }, "review").state).toBe("locked");
    // Through, or not needed: the review is the current step.
    for (const gates of ["passed", "skipped"] as const) {
      expect(at({ step: "review", pr, gates }, "gates")).toMatchObject({
        state: gates,
        detail: null,
      });
      expect(at({ step: "review", pr, gates }, "review")).toMatchObject({
        state: "working",
        current: true,
      });
      expect(at({ step: "done", pr: { state: "merged" }, gates }, "gates").state).toBe(gates);
    }
    // Back with its builder for a revise round: the gates haven't been reached again.
    expect(at({ step: "implement", pr, gates: "failed" }, "gates").state).toBe("locked");
    // Work that stopped on its gates stopped there, not at Review.
    expect(marks({ type: "bug", step: "stopped", prepared: true, pr, gates: "failed" })).toEqual([
      "intake:passed",
      "reproduce:passed",
      "implement:passed",
      "gates:failed",
      "review:locked",
      "merge:locked",
    ]);
    expect(at({ step: "stopped", pr, gates: "passed" }, "review").state).toBe("failed");
    // A project with no pull request gates: Passed, and the rail says what stood behind it,
    // wherever the work is now.
    for (const step of ["review", "merge", "done"] as const) {
      const only = at({ step, pr, gates: "passed", gatesDiffRulesOnly: true }, "gates");
      expect(only).toMatchObject({ state: "passed", detail: DIFF_RULES_ONLY });
    }
    expect(DIFF_RULES_ONLY).toBe("Diff rules only, no gates set");
    // Never beside another state, and not when gates did run.
    expect(at({ step: "review", pr, gates: "passed" }, "gates").detail).toBeNull();
    for (const gates of ["checking", "failed", "skipped"] as const) {
      const other = at({ step: "review", pr, gates, gatesDiffRulesOnly: true }, "gates");
      expect(other.detail).not.toBe(DIFF_RULES_ONLY);
    }
    expect(
      at({ step: "implement", pr, gates: "passed", gatesDiffRulesOnly: true }, "gates"),
    ).toMatchObject({
      state: "locked",
      detail: null,
    });
    for (const s of GatesStanding.options)
      expect(GatesStanding.parse(JSON.parse(JSON.stringify(s)))).toBe(s);
    expect(GatesStanding.safeParse("off").success).toBe(true);
    expect(GatesStanding.safeParse("running").success).toBe(false);
  });
});
