import { describe, expect, it } from "vitest";
import {
  checkAcceptance,
  criterionIds,
  criterionOwner,
  FactoryAcceptanceDecisionRequest,
  FactoryAcceptanceSubmission,
  FactoryAnalysisReport,
  FactoryItem,
  FactoryPlan,
  FactoryPlanSubmission,
  type FactoryPlanSubmissionInit,
  factoryNeed,
  factoryNeedLabel,
  gateTrail,
  partLabel,
  pipelineStep,
  planAllowance,
  planHeld,
  planStanding,
  planStopLine,
  storedPlan,
  unconfirmedCriteria,
  validatePlan,
} from "../src";
import { ts } from "./fixtures";

/** Planned features (§10.1 Plan, Parts and Accept): the plan, its validation, parts and Accept. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const CRITERIA = ["A CSV downloads", "Columns match the table", "Only exporters get it"];

const part = (title: string, criteria: string[]) => ({
  title,
  summary: `${title}, built`,
  criteria,
  proof: criteria.map((criterion) => ({ criterion, how: `test for ${criterion}` })),
});

const PLAN: FactoryPlanSubmissionInit = {
  parts: [part("CSV writer", ["C2"]), part("Permissions", ["C3"]), part("Download", ["C1"])],
};

const plan = (init: FactoryPlanSubmissionInit = PLAN) => FactoryPlanSubmission.parse(init);

describe("the plan", () => {
  it("round-trips a submission and the stored plan, with defaults on a bare one", () => {
    const sub = roundTrip(FactoryPlanSubmission, PLAN);
    expect(sub.parts[0]).toMatchObject({ title: "CSV writer", expectedFiles: [] });
    const stored = roundTrip(FactoryPlan, storedPlan(sub, CRITERIA, ts));
    expect(stored).toMatchObject({
      phase: "proposed",
      current: null,
      fixRounds: 0,
      accept: null,
      readyAt: null,
      criteria: [
        { id: "C1", text: "A CSV downloads" },
        { id: "C2", text: "Columns match the table" },
        { id: "C3", text: "Only exporters get it" },
      ],
    });
    expect(stored.parts.map((p) => [p.id, p.kind, p.state, p.rounds, p.sends])).toEqual([
      ["P1", "planned", "next", 0, 0],
      ["P2", "planned", "next", 0, 0],
      ["P3", "planned", "next", 0, 0],
    ]);
    expect(FactoryPlan.parse({ submittedAt: ts })).toMatchObject({ phase: "proposed", parts: [] });
    expect(criterionIds(CRITERIA)).toEqual(["C1", "C2", "C3"]);
  });

  it("is on a stored item, null when absent (items saved before plans)", () => {
    const shape = FactoryItem.shape.plan;
    expect(shape.parse(undefined)).toBeNull();
  });

  it("is decided by the analysis, which needs a spec and criteria", () => {
    const ok = FactoryAnalysisReport.safeParse({
      decision: "plan",
      summary: "Large",
      spec: "Export",
      acceptanceCriteria: ["A CSV downloads"],
    });
    expect(ok.success).toBe(true);
    expect(FactoryAnalysisReport.safeParse({ decision: "plan", summary: "Large" }).success).toBe(
      false,
    );
  });
});

describe("validatePlan", () => {
  it("accepts a plan where every criterion is owned and proven", () => {
    expect(validatePlan(plan(), CRITERIA)).toEqual([]);
    // Two parts may share a criterion.
    const shared = plan({ parts: [part("Aaa", ["C1", "C2"]), part("Bbb", ["C2", "C3"])] });
    expect(validatePlan(shared, CRITERIA)).toEqual([]);
  });

  it("refuses fewer than 2 parts or more than 8", () => {
    expect(validatePlan(plan({ parts: [part("All", ["C1", "C2", "C3"])] }), CRITERIA)).toEqual([
      expect.stringMatching(/at least 2 parts \(this one has 1\)/),
    ]);
    const nine = Array.from({ length: 9 }, (_, i) => part(`Part ${i}`, [`C${(i % 3) + 1}`]));
    expect(validatePlan(plan({ parts: nine }), CRITERIA)).toEqual([
      expect.stringMatching(/at most 8 parts \(this one has 9\)/),
    ]);
  });

  it("refuses a criterion no part owns, a part that owns none, and unknown ids", () => {
    const problems = validatePlan(
      plan({ parts: [part("Writer", ["C2"]), part("Nothing", []), part("Odd", ["C9"])] }),
      CRITERIA,
    );
    expect(problems).toEqual([
      'Part 2 ("Nothing") owns no criterion: nothing could check it.',
      'Part 3 ("Odd") names `C9`, which isn\'t a criterion.',
      "No part owns `C1`: it would never be built.",
      "No part owns `C3`: it would never be built.",
    ]);
  });

  it("refuses an owned criterion without proof, and proof of one the part doesn't own", () => {
    const sub = plan({
      parts: [
        {
          title: "Writer",
          summary: "x",
          criteria: ["C1", "C2"],
          proof: [{ criterion: "C1", how: "t" }],
        },
        {
          title: "Rest",
          summary: "x",
          criteria: ["C3"],
          proof: [
            { criterion: "C3", how: "t" },
            { criterion: "C1", how: "t" },
          ],
        },
      ],
    });
    expect(validatePlan(sub, CRITERIA)).toEqual([
      'Part 1 ("Writer") gives no proof for `C2`.',
      'Part 2 ("Rest") proves `C1`, which it doesn\'t own.',
    ]);
  });

  it("refuses a plan for a feature without criteria", () => {
    expect(validatePlan(plan({ parts: [part("Aaa", []), part("Bbb", [])] }), [])).toContain(
      "The feature has no criteria to plan against.",
    );
  });
});

const stored = (phase: FactoryPlan["phase"], current: number | null = null): FactoryPlan => ({
  ...storedPlan(plan(), CRITERIA, ts),
  phase,
  current,
});

describe("parts and progress", () => {
  it("labels where the build is, and where a stopped one stopped", () => {
    const p = stored("building", 1);
    p.parts[1] = { ...(p.parts[1] as FactoryPlan["parts"][number]), state: "review" };
    expect(partLabel(p)).toBe("Part 2 of 3 · review");
    expect(partLabel(stored("proposed"))).toBe("Plan · 3 parts");
    expect(partLabel(stored("accept"))).toBe("Accept");
    expect(partLabel(null)).toBeNull();
    expect(planStopLine({ plan: p, reason: "tests still fail after 3 rounds" })).toBe(
      "Stopped at P2: tests still fail after 3 rounds. Retry resumes at P2.",
    );
    expect(planStopLine({ plan: stored("proposed"), reason: "x" })).toBeNull();
  });

  it("holds the item at Plan only while proposed and building", () => {
    expect(planHeld({ stage: "building", plan: stored("proposed") })).toBe(true);
    expect(planHeld({ stage: "building", plan: stored("building", 0) })).toBe(false);
    expect(planHeld({ stage: "failed", plan: stored("proposed") })).toBe(false);
    expect(planHeld({ stage: "building", plan: null })).toBe(false);
  });

  it("scales the allowance with the parts, fix parts included", () => {
    expect(planAllowance({ plan: null })).toBe(1);
    expect(planAllowance({ plan: stored("building", 0) })).toBe(3);
  });

  it("names the part that owns a criterion last", () => {
    const p = stored("building", 0);
    expect(criterionOwner(p, "C3")?.id).toBe("P2");
    p.parts.push({ ...(p.parts[1] as FactoryPlan["parts"][number]), id: "P4", kind: "fix" });
    expect(criterionOwner(p, "C3")?.id).toBe("P4");
    expect(criterionOwner(p, "C9")).toBeNull();
  });
});

describe("Accept", () => {
  const verdict = (ids: string[], v: "met" | "not_met" | "unverifiable" = "met") =>
    FactoryAcceptanceSubmission.parse({
      summary: "Checked",
      criteria: ids.map((id) => ({ id, verdict: v, evidence: `pnpm test ${id}` })),
    });
  const criteria = stored("accept").criteria;

  it("refuses a verdict that leaves a criterion out, names an unknown one or repeats one", () => {
    expect(checkAcceptance(verdict(["C1", "C2", "C3"]), criteria)).toEqual([]);
    expect(checkAcceptance(verdict(["C1", "C3"]), criteria)).toEqual([
      '`C2` has no verdict: "Columns match the table".',
    ]);
    expect(checkAcceptance(verdict(["C1", "C2", "C3", "C7", "C1"]), criteria)).toEqual([
      "`C7` isn't a criterion of this feature.",
      "`C1` has more than one verdict.",
    ]);
  });

  it("needs evidence for every verdict", () => {
    const bare = FactoryAcceptanceSubmission.safeParse({
      summary: "x",
      criteria: [{ id: "C1", verdict: "met", evidence: " " }],
    });
    expect(bare.success).toBe(false);
  });

  it("round-trips a person's decision and lists what waits for them", () => {
    expect(roundTrip(FactoryAcceptanceDecisionRequest, { decision: "confirm" })).toEqual({
      decision: "confirm",
    });
    expect(
      FactoryAcceptanceDecisionRequest.safeParse({ decision: "fix", criteria: ["C1"] }).success,
    ).toBe(false);
    const accept = {
      state: "waiting" as const,
      askedAt: ts,
      head: "abc",
      submittedAt: ts,
      summary: "x",
      criteria: [
        { id: "C1", verdict: "met" as const, evidence: "e", confirmedAt: null },
        { id: "C2", verdict: "unverifiable" as const, evidence: "e", confirmedAt: null },
        { id: "C3", verdict: "unverifiable" as const, evidence: "e", confirmedAt: ts },
      ],
    };
    expect(unconfirmedCriteria(accept).map((c) => c.id)).toEqual(["C2"]);
    expect(
      factoryNeed(
        { stage: "verifying", failureKind: null, finishedAt: null, updatedAt: ts, attempts: 0 },
        { now: 0, ownsOpenPr: true, acceptWaiting: 1 },
      ),
    ).toBe("confirm_acceptance");
    expect(factoryNeedLabel("confirm_acceptance", { attempts: 0, prNumber: 3, criteria: 1 })).toBe(
      "Confirm 1 criterion",
    );
    expect(factoryNeedLabel("approve_spec", { attempts: 0, prNumber: null, parts: 4 })).toBe(
      "Approve the plan (4 parts)",
    );
  });
});

describe("the step and the rail", () => {
  const base = {
    stage: "building",
    type: "feature" as const,
    investigation: {
      kind: "analysis" as const,
      outcome: "plan" as const,
      summary: "Large",
      details: null,
      testPath: null,
      at: ts,
    },
    checks: [],
    review: null,
  };

  it("is at Plan until the first part starts, then Implement, then Accept", () => {
    expect(pipelineStep({ ...base, plan: null })).toBe("plan");
    expect(
      pipelineStep({ ...base, plan: stored("proposed"), specApproval: { state: "pending" } }),
    ).toBe("plan");
    expect(pipelineStep({ ...base, plan: stored("building", 0) })).toBe("implement");
    expect(pipelineStep({ ...base, stage: "verifying", plan: stored("building", 0) })).toBe(
      "review",
    );
    expect(pipelineStep({ ...base, stage: "verifying", plan: stored("accept") })).toBe("accept");
  });

  it("skips Plan and Accept for a feature built in one go, and for a mechanical one", () => {
    const oneGo = planStanding({
      ...base,
      investigation: { ...base.investigation, outcome: "implement" },
    });
    expect(oneGo?.plan?.state).toBe("skipped");
    const mechanical = planStanding({
      ...base,
      mechanical: { by: "user", login: null, at: ts, clearedAt: null, clearedReason: null },
    });
    expect(mechanical?.plan).toEqual({ state: "skipped", detail: "Mechanical: no plan" });
    expect(planStanding({ ...base, type: "bug" })).toBeNull();
    expect(planStanding({ ...base, investigation: null })).toBeNull();
    const trail = gateTrail({
      type: "feature",
      step: "implement",
      plan: oneGo,
      pr: null,
      builderSessionId: "b",
      reviewerSessionId: null,
      activeSessionId: "b",
    });
    const state = (id: string) => trail.find((s) => s.step === id)?.state;
    expect([state("plan"), state("accept")]).toEqual(["skipped", "skipped"]);
  });

  it("waits on a person at Plan, names the part being built, and flags Accept", () => {
    const waiting = planStanding({
      ...base,
      plan: stored("proposed"),
      specApproval: { state: "pending" },
    });
    const trail = gateTrail({
      type: "feature",
      step: "plan",
      plan: waiting,
      pr: null,
      builderSessionId: "b",
      reviewerSessionId: null,
      activeSessionId: "b",
    });
    expect(trail.find((s) => s.step === "plan")).toMatchObject({
      state: "waiting_person",
      detail: "Waiting for you to approve the plan (3 parts)",
    });
    const building = planStanding({ ...base, plan: stored("building", 1) });
    const at = gateTrail({
      type: "feature",
      step: "implement",
      plan: building,
      pr: { state: "draft" },
      builderSessionId: "b",
      reviewerSessionId: "r",
      activeSessionId: "b",
    });
    expect(at.find((s) => s.step === "plan")?.state).toBe("passed");
    expect(at.find((s) => s.step === "implement")?.detail).toBe("P2 of 3: Permissions");
    const flagged = stored("done");
    flagged.accept = {
      state: "flagged",
      askedAt: ts,
      head: "h",
      submittedAt: ts,
      summary: "s",
      criteria: [{ id: "C1", verdict: "unverifiable", evidence: "e", confirmedAt: null }],
    };
    const done = gateTrail({
      type: "feature",
      step: "merge",
      plan: planStanding({ ...base, stage: "verifying", plan: flagged }),
      pr: { state: "open" },
      builderSessionId: "b",
      reviewerSessionId: "r",
      activeSessionId: null,
    });
    expect(done.find((s) => s.step === "accept")).toMatchObject({
      state: "passed_assumed",
      detail: "1 unverifiable, flagged",
      sessionId: "r",
    });
  });
});
