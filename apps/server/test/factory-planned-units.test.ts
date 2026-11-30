import {
  FactoryItem,
  FactoryLimits,
  type FactoryPlan,
  FactoryPlanSubmission,
  FactoryTuning,
  type MergeCheck,
  storedPlan,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { budgetOf } from "../src/services/factory/item-budget";
import { AFTER_LAST_PART, partChecks, sizeTuning } from "../src/services/factory/part-checks";
import { implementStep, reReviewPrompt } from "../src/services/factory/prompts";
import { acceptPrompt, partStep } from "../src/services/factory/prompts-plan";
import { spotCheckReason } from "../src/services/factory/spot-checks";

/** The pure pieces of planned features (§10.1 Parts): what a part waits on, and the limits. */

const at = "2026-12-01T10:00:00.000Z";
const check = (name: MergeCheck["name"], state: MergeCheck["state"], escalate = false) => ({
  name,
  state,
  detail: null,
  escalate,
  at,
});

const plan = (phase: FactoryPlan["phase"], current: number | null): FactoryPlan => ({
  ...storedPlan(
    FactoryPlanSubmission.parse({
      parts: ["Writer", "Button", "Rights"].map((title, i) => ({
        title,
        summary: `${title} part`,
        criteria: [`C${i + 1}`],
        proof: [{ criterion: `C${i + 1}`, how: "a test" }],
      })),
    }),
    ["A CSV downloads", "Columns match", "Only exporters"],
    at,
  ),
  phase,
  current,
});

describe("a part's checks", () => {
  it("leaves CI, test results, screenshots and protected paths for the final head", () => {
    const { checks, outcome } = partChecks(
      [
        check("protected_paths", "fail", true),
        check("ci", "fail"),
        check("gates", "pass"),
        check("review", "pass"),
        check("test_results", "pending"),
        check("ui_evidence", "skipped"),
      ],
      false,
    );
    expect(outcome).toBe("pass");
    expect(checks.find((c) => c.name === "ci")).toMatchObject({
      state: "pending",
      detail: AFTER_LAST_PART,
    });
    expect(checks.find((c) => c.name === "protected_paths")?.escalate).toBe(false);
    expect(checks.find((c) => c.name === "ui_evidence")?.state).toBe("skipped");
  });

  it("fails on its gates, diff rules or review, and waits on them and on conflicts", () => {
    expect(partChecks([check("gates", "fail"), check("review", "pass")], false).outcome).toBe(
      "fail",
    );
    expect(partChecks([check("diff_rules", "fail")], false).outcome).toBe("fail");
    expect(partChecks([check("gates", "pass"), check("review", "pending")], false).outcome).toBe(
      "pending",
    );
    expect(partChecks([check("gates", "pass"), check("review", "pass")], true).outcome).toBe(
      "pending",
    );
  });
});

describe("the adapted limits", () => {
  const tuning = FactoryTuning.parse({ maxChangedLines: 1_000, maxChangedFiles: 10 });

  it("grows the size allowance by one limit per part built so far", () => {
    expect(sizeTuning(tuning, { plan: null })).toBe(tuning);
    expect(sizeTuning(tuning, { plan: plan("proposed", null) })).toBe(tuning);
    expect(sizeTuning(tuning, { plan: plan("building", 1) })).toMatchObject({
      maxChangedLines: 2_000,
      maxChangedFiles: 20,
    });
    expect(sizeTuning(tuning, { plan: plan("done", 2) }).maxChangedLines).toBe(3_000);
    const unlimited = FactoryTuning.parse({ maxChangedLines: null });
    expect(sizeTuning(unlimited, { plan: plan("building", 0) }).maxChangedLines).toBeNull();
  });

  it("multiplies the per-item spend cap by the parts", () => {
    const limits = FactoryLimits.parse({ itemBudget: { usd: 5, tokens: 100 } });
    expect(budgetOf(limits, { plan: null })).toBe(limits);
    expect(budgetOf(limits, { plan: plan("building", 0) }).itemBudget).toEqual({
      usd: 15,
      tokens: 300,
    });
    const usdOnly = FactoryLimits.parse({ itemBudget: { usd: 2 } });
    expect(budgetOf(usdOnly, { plan: plan("building", 0) }).itemBudget).toEqual({ usd: 6 });
  });

  it("always sets a planned merge aside for a spot-check", () => {
    const item = {
      id: "x",
      source: "issue" as const,
      trust: "trusted" as const,
      largeChange: null,
    };
    expect(spotCheckReason({ ...item, plan: plan("done", 2) }, 0.1, true)).toBe("large_change");
  });
});

describe("the briefs", () => {
  const item = (p: FactoryPlan | null) =>
    FactoryItem.parse({
      id: "i1",
      projectId: "p1",
      workKey: "issue:3",
      title: "Export",
      summary: "Export invoices",
      source: "issue",
      area: null,
      acceptanceCriteria: ["A CSV downloads", "Columns match", "Only exporters"],
      score: null,
      stage: "building",
      type: "feature",
      investigation: {
        kind: "analysis",
        outcome: "plan",
        summary: "Large",
        details: "The spec",
        testPath: null,
        at,
      },
      plan: p,
      issue: null,
      pr: { number: 7, url: "https://github.com/a/b/pull/7", state: "draft" },
      builderSessionId: null,
      builderProvider: null,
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
    });

  it("asks for the plan, then names one part at a time", () => {
    expect(implementStep(item(null))).toMatch(/\*\*Plan\*\*[\s\S]*C3\. Only exporters/);
    expect(implementStep(item(plan("proposed", null)))).toMatch(/plan waits before it is built/);
    const second = plan("building", 1);
    second.parts[0] = { ...(second.parts[0] as FactoryPlan["parts"][number]), state: "approved" };
    second.parts[1] = {
      ...(second.parts[1] as FactoryPlan["parts"][number]),
      state: "review",
      baseHead: "abc",
    };
    const text = partStep(item(second));
    expect(text).toMatch(/\*\*Part 2 of 3\*\*[\s\S]*\*\*P2: Button\*\*[\s\S]*C2\. Columns match/);
    expect(text).toContain("Approved already: P1 (Writer).");
    expect(text).not.toContain("<spec>");
    expect(reReviewPrompt(item(second))).toMatch(/git log --no-merges abc\.\.HEAD/);
  });

  it("asks Accept for every criterion, with evidence", () => {
    expect(acceptPrompt(item(plan("accept", 2)), "fff")).toMatch(
      /at `fff`[\s\S]*C1\. A CSV downloads\nC2\. Columns match\nC3\. Only exporters[\s\S]*factory_submit_acceptance/,
    );
  });
});
