import type {
  GateState,
  GateTrailStep,
  PipelineStep,
  PrGatesResponse,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { foldsAway, gateChips, mergeChecklist, railSegments } from "@/lib/rail-steps";

const step = (
  id: PipelineStep,
  state: GateState,
  current = false,
  detail: string | null = null,
): GateTrailStep => ({
  step: id,
  worker: "agent",
  gate: id,
  state,
  current,
  sessionId: null,
  detail,
});

describe("which steps fold away", () => {
  it("folds passed and skipped steps before the current one, never the current or a failure", () => {
    const trail = [
      step("clarify", "skipped"),
      step("implement", "passed"),
      step("gates", "failed"),
      step("review", "working", true),
      step("merge", "locked"),
    ];
    expect(trail.map((_, i) => foldsAway(trail, i))).toEqual([true, true, false, false, false]);
  });

  it("keeps an assumption open, and folds every passed step of finished work", () => {
    const trail = [step("clarify", "passed_assumed"), step("implement", "passed", true)];
    expect(trail.map((_, i) => foldsAway(trail, i))).toEqual([false, false]);
    const done = [step("implement", "passed"), step("merge", "passed")];
    expect(done.map((_, i) => foldsAway(done, i))).toEqual([true, true]);
  });
});

describe("the compact bar's segments", () => {
  it("has one segment per step, toned by its state, with its name, state and note", () => {
    const trail = [
      step("implement", "passed"),
      step("gates", "failed", true, "`Tests` failed (exit 1)."),
      step("review", "locked"),
      step("merge", "off"),
    ];
    const segments = railSegments(
      trail,
      (s) => s.toUpperCase(),
      (s) => `<${s}>`,
    );
    expect(segments.map((s) => s.tone)).toEqual(["done", "failed", "muted", "muted"]);
    expect(segments[1]).toMatchObject({
      step: "gates",
      current: true,
      text: "GATES: <failed>. `Tests` failed (exit 1).",
    });
    expect(segments[0]?.text).toBe("IMPLEMENT: <passed>");
  });
});

describe("the merge checklist", () => {
  const ready = {
    ci: "success" as const,
    mergeable: "mergeable" as const,
    reviewDecision: "none" as const,
    gates: "passed" as const,
    review: "passed" as const,
  };

  it("ticks everything a ready pull request has", () => {
    const list = mergeChecklist(ready);
    expect(list.map((c) => [c.id, c.ok])).toEqual([
      ["ci", true],
      ["gates", true],
      ["review", true],
      ["conflicts", true],
    ]);
  });

  it("marks what is missing, and what isn't known yet", () => {
    const list = mergeChecklist({
      ...ready,
      review: "working",
      ci: "pending",
      mergeable: "unknown",
    });
    expect(list.map((c) => [c.id, c.ok, c.detail])).toEqual([
      ["ci", null, "Running"],
      ["gates", true, "Passed"],
      ["review", false, "Not reviewed yet"],
      ["conflicts", null, "GitHub hasn't worked it out yet"],
    ]);
    const red = mergeChecklist({
      ...ready,
      gates: "failed",
      mergeable: "conflicting",
      reviewDecision: "changes_requested",
    });
    expect(red.filter((c) => c.ok === false).map((c) => c.id)).toEqual([
      "gates",
      "review",
      "conflicts",
    ]);
  });

  it("counts a review that isn't required, and leaves Review out of a flow without it", () => {
    expect(mergeChecklist({ ...ready, review: "skipped" })[2]).toMatchObject({
      ok: true,
      detail: "Not required",
    });
    expect(mergeChecklist({ ...ready, review: null }).map((c) => c.id)).toEqual([
      "ci",
      "gates",
      "conflicts",
    ]);
  });
});

describe("the gate chips", () => {
  const result = (name: string, status: "passed" | "failed", head = "abc1234") => ({
    command: `pnpm ${name}`,
    name,
    kind: "other" as const,
    source: "pr" as const,
    head,
    status,
    exitCode: status === "passed" ? 0 : 1,
    durationMs: 1200,
    at: "2026-12-01T10:00:00.000Z",
  });

  it("reads the pull request's results on its head, with durations", () => {
    const gates = {
      record: {
        gates: [
          result("Lint", "passed"),
          result("Tests", "failed"),
          result("Tests", "passed", "old"),
        ],
        diffRules: null,
      },
      standing: { state: "failed", head: "abc1234", detail: null },
    } as unknown as PrGatesResponse;
    expect(gateChips(gates, null).map((c) => [c.name, c.status, c.durationMs])).toEqual([
      ["Lint", "passed", 1200],
      ["Tests", "failed", 1200],
    ]);
  });

  it("reads a session's checks before there is a pull request", () => {
    const checks = {
      commands: [{ command: "pnpm lint", name: "Lint" }, { command: "pnpm test" }],
      untilPass: true,
      maxRounds: 3,
      lastRun: { failing: ["pnpm test"], checkpoint: 2 },
    };
    expect(gateChips(null, checks).map((c) => [c.name, c.status])).toEqual([
      ["Lint", "passed"],
      ["pnpm test", "failed"],
    ]);
    expect(gateChips(null, { ...checks, lastRun: undefined })[0]?.status).toBe("pending");
    expect(gateChips(null, { ...checks, untilPass: false })).toEqual([]);
  });
});
