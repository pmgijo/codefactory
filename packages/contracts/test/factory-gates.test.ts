import { describe, expect, it } from "vitest";
import {
  checksOf,
  DiffRule,
  DiffRuleFinding,
  DiffRulesResult,
  FactoryAllowFindingRequest,
  FactoryItem,
  FactoryItemRail,
  FactoryItemResponse,
  FactoryItemStage,
  GateAllowance,
  GateResult,
  gateFails,
  MergeCheck,
  MergeCheckName,
  PipelineStep,
  pipelineStep,
  prGates,
  SpotCheck,
  unallowedFindings,
} from "../src";
import { ts } from "./fixtures";

/** Gates on the pull request (§10.1): results per head, diff-rule findings and allowances. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const finding = {
  key: "suppression:src/a.ts:// @ts-ignore",
  rule: "suppression" as const,
  path: "src/a.ts",
  line: 12,
  text: "// @ts-ignore",
};

describe("a gate's result on a head", () => {
  it("round-trips a result, with its defaults for a plain one", () => {
    const full = {
      command: "pnpm test",
      name: "Tests",
      kind: "tests" as const,
      source: "pr" as const,
      head: "abc1234",
      status: "failed" as const,
      exitCode: 1,
      durationMs: 4200,
      outputTail: "1 failed",
      onBase: true,
      carriedFrom: "9f8e7d6",
      at: ts,
    };
    expect(roundTrip(GateResult, full)).toEqual(full);
    const plain = { command: "pnpm audit", head: "abc1234", status: "passed", exitCode: 0, at: ts };
    expect(roundTrip(GateResult, plain)).toEqual({ ...plain, kind: "other", source: "pr" });
    // Only runs that finished are recorded.
    for (const status of ["pending", "running", "cancelled"])
      expect(GateResult.safeParse({ ...plain, status }).success).toBe(false);
    expect(GateResult.safeParse({ ...plain, head: "" }).success).toBe(false);
  });

  it("fails the merge only when it failed and isn't red on the default branch too", () => {
    expect(gateFails({ status: "passed" })).toBe(false);
    expect(gateFails({ status: "failed" })).toBe(true);
    expect(gateFails({ status: "timed_out" })).toBe(true);
    expect(gateFails({ status: "failed", onBase: true })).toBe(false);
    expect(gateFails({ status: "timed_out", onBase: true })).toBe(false);
  });
});

describe("what the diff rules found", () => {
  it("round-trips a finding and a head's findings", () => {
    expect(DiffRule.options).toEqual(["suppression", "tests_off", "gate_config", "placeholder"]);
    expect(roundTrip(DiffRuleFinding, finding)).toEqual(finding);
    // A finding about the whole file has no line.
    const whole = { ...finding, key: "tests_off:a.test.ts:deleted", line: null, text: "deleted" };
    expect(roundTrip(DiffRuleFinding, whole)).toEqual(whole);
    expect(DiffRuleFinding.safeParse({ ...finding, rule: "style" }).success).toBe(false);
    expect(DiffRuleFinding.safeParse({ ...finding, line: 0 }).success).toBe(false);
    const result = {
      head: "abc1234",
      findings: [finding],
      unchecked: ["a.png"],
      partial: true,
      at: ts,
    };
    expect(roundTrip(DiffRulesResult, result)).toEqual(result);
    expect(DiffRulesResult.parse({ head: "abc1234", findings: [], at: ts })).toMatchObject({
      unchecked: [],
      partial: false,
    });
    // A revert that is exactly the reverse of its merge isn't read at all.
    const exact = { head: "abc1234", findings: [], unchecked: [], partial: false, at: ts };
    expect(roundTrip(DiffRulesResult, { ...exact, exactRevert: true })).toEqual({
      ...exact,
      exactRevert: true,
    });
    expect(roundTrip(DiffRulesResult, exact)).toEqual(exact);
  });
});

describe("a person's allowance", () => {
  const allowance = {
    key: finding.key,
    rule: finding.rule,
    path: finding.path,
    text: finding.text,
    by: "user" as const,
    reason: "The upstream types are wrong",
    at: ts,
  };

  it("round-trips, needs a reason, and is only ever a person's", () => {
    expect(roundTrip(GateAllowance, allowance)).toEqual(allowance);
    expect(GateAllowance.safeParse({ ...allowance, reason: "  " }).success).toBe(false);
    for (const by of ["pm", "agent", "factory"])
      expect(GateAllowance.safeParse({ ...allowance, by }).success).toBe(false);
    const req = { key: finding.key, reason: "Known" };
    expect(roundTrip(FactoryAllowFindingRequest, req)).toEqual(req);
    expect(FactoryAllowFindingRequest.safeParse({ key: finding.key }).success).toBe(false);
  });

  it("covers that exact finding only", () => {
    const other = { ...finding, key: "suppression:src/b.ts:// @ts-ignore", path: "src/b.ts" };
    expect(unallowedFindings([finding, other], [allowance])).toEqual([other]);
    expect(unallowedFindings([finding], [])).toEqual([finding]);
    expect(unallowedFindings([], [allowance])).toEqual([]);
  });
});

describe("which checks are pull request gates", () => {
  it("takes the checks at the pr stage, in order, and none from a project without checks", () => {
    const checks = checksOf({
      checks: [
        "pnpm typecheck",
        { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" },
        { command: "pnpm lint", stage: "turn" },
        { command: "pnpm audit", kind: "security", stage: "pr" },
      ],
    });
    expect(prGates(checks).map((c) => c.command)).toEqual(["pnpm test", "pnpm audit"]);
    expect(prGates(checksOf(null))).toEqual([]);
  });
});

describe("where the gates are recorded", () => {
  it("adds the two merge checks and the rail-only step", () => {
    expect(MergeCheckName.options).toEqual(expect.arrayContaining(["gates", "diff_rules"]));
    for (const name of ["gates", "diff_rules"]) {
      const check = { name, state: "fail", detail: "Tests failed", escalate: false, at: ts };
      expect(roundTrip(MergeCheck, check)).toEqual(check);
    }
    expect(PipelineStep.safeParse("gates").success).toBe(true);
    expect(roundTrip(SpotCheck, { reason: "allowance", state: "pending", sampledAt: ts })).toEqual({
      reason: "allowance",
      state: "pending",
      sampledAt: ts,
      checkedAt: null,
      note: null,
      issue: null,
    });
  });

  it("reads an item from before the gates as having none", () => {
    const shape = FactoryItem.shape;
    expect(shape.gates.parse(undefined)).toEqual([]);
    expect(shape.diffRules.parse(undefined)).toBeNull();
    expect(shape.allowances.parse(undefined)).toEqual([]);
  });

  it("carries the rail's data on the item response, null from a server without it", () => {
    const rail = { step: "review" as const, activeSessionId: "s2", mergeWaitsOnPerson: false };
    expect(roundTrip(FactoryItemRail, rail)).toEqual(rail);
    expect(FactoryItemRail.safeParse({ ...rail, step: "ship" }).success).toBe(false);
    expect(FactoryItemResponse.shape.rail.parse(undefined)).toBeNull();
    expect(FactoryItemResponse.shape.rail.parse(rail)).toEqual(rail);
  });
});

describe("the pipeline step with gates on the pull request", () => {
  const at = (checks: Array<{ name: string; state: string }>, stage = "verifying") =>
    pipelineStep({ stage, type: "feature", investigation: null, checks, review: null });

  it("stays where it was: gates that run or failed leave the item at Review", () => {
    const others = [
      { name: "ci", state: "pass" },
      { name: "review", state: "pass" },
    ];
    for (const state of ["pending", "fail"]) {
      expect(at([...others, { name: "gates", state }])).toBe("review");
      expect(at([...others, { name: "diff_rules", state }])).toBe("review");
    }
    // Passed or skipped, they count like every other check: all through means Merge.
    for (const state of ["pass", "skipped"]) {
      const checks = [...others, { name: "gates", state }, { name: "diff_rules", state }];
      expect(at(checks)).toBe("merge");
    }
  });

  it("is never the Gates step, whatever the item's stage or checks", () => {
    const sets = [
      [],
      ...["pending", "fail", "pass", "skipped"].map((s) => [{ name: "gates", state: s }]),
    ];
    for (const stage of FactoryItemStage.options)
      for (const checks of sets) expect(at(checks, stage)).not.toBe("gates");
  });
});
