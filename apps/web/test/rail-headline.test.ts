import type { GateState, GateTrailStep, PipelineStep } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { type HeadlineFacts, railHeadline } from "@/lib/rail-headline";

const STEPS: PipelineStep[] = ["implement", "gates", "review", "merge"];

/** A session trail with the work at `at`: steps before it passed, after it locked. */
function trail(
  at: PipelineStep,
  state: GateState,
  overrides: Partial<Record<PipelineStep, Partial<GateTrailStep>>> = {},
) {
  const i = STEPS.indexOf(at);
  return STEPS.map((step, j) => ({
    step,
    worker: "agent" as const,
    gate: step,
    state: j < i ? ("passed" as const) : j === i ? state : ("locked" as const),
    current: j === i,
    sessionId: null,
    detail: null,
    ...overrides[step],
  }));
}

const label = (s: PipelineStep) => s[0]?.toUpperCase() + s.slice(1);

const facts = (patch: Partial<HeadlineFacts> = {}): HeadlineFacts => ({
  trail: trail("implement", "working"),
  label,
  openQuestions: 0,
  failingGates: [],
  reviewer: null,
  pr: null,
  checksOff: false,
  canTurnOnChecks: false,
  ...patch,
});

const openPr = {
  state: "open" as const,
  mergeable: "mergeable" as const,
  checks: "success" as const,
};

describe("the rail's headline", () => {
  it("says the work is in progress, with nothing to do", () => {
    expect(railHeadline(facts())).toEqual({
      tone: "running",
      text: "Implement in progress",
      action: null,
    });
  });

  it("asks for answers to open questions first", () => {
    const h = railHeadline(facts({ openQuestions: 2, failingGates: ["Tests"] }));
    expect(h.text).toBe("Waiting on you: 2 questions");
    expect(h.action).toEqual({ kind: "answer", label: "Answer" });
    expect(railHeadline(facts({ openQuestions: 1 })).text).toBe("Waiting on you: 1 question");
    const one = facts({
      openQuestions: 1,
      firstQuestion: "How should failed webhooks be retried?",
    });
    expect(railHeadline(one).text).toBe("Waiting on you: How should failed webhooks be retried?");
  });

  it("names the failing gates and offers their failures", () => {
    const failing = facts({
      trail: trail("review", "locked", { gates: { state: "failed", current: true } }),
      failingGates: ["Tests", "Lint"],
      pr: openPr,
    });
    const h = railHeadline(failing);
    expect(h).toEqual({
      tone: "failed",
      text: "Gates failing: Tests, Lint",
      action: { kind: "show_failures", label: "Show failures" },
    });
    // A diff rule's finding fails the gates with no gate failing: the trail's note says why.
    const finding = facts({
      trail: trail("gates", "failed", { gates: { detail: "1 finding not allowed" } }),
    });
    expect(railHeadline(finding).text).toBe("Gates failing: 1 finding not allowed");
  });

  it("offers to retry a review that stopped without a verdict", () => {
    const h = railHeadline(
      facts({
        trail: trail("review", "working"),
        reviewer: { status: "stopped", result: null },
        pr: openPr,
      }),
    );
    expect(h).toEqual({
      tone: "failed",
      text: "Stopped at Review: the reviewer was stopped",
      action: { kind: "retry_review", label: "Retry review" },
    });
    const failed = railHeadline(
      facts({ trail: trail("review", "working"), reviewer: { status: "failed", result: null } }),
    );
    expect(failed.text).toBe("Stopped at Review: the reviewer failed");
  });

  it("gives the reviewer's own summary when it asked for changes", () => {
    const reviewer = {
      status: "completed" as const,
      result: {
        outcome: "partial" as const,
        summary: "Request changes: the focus ring is missing",
      },
    };
    const h = railHeadline(facts({ trail: trail("review", "working"), reviewer, pr: openPr }));
    expect(h).toEqual({
      tone: "waiting",
      text: "Review: Request changes: the focus ring is missing",
      action: null,
    });
  });

  it("says where other work stopped", () => {
    const h = railHeadline(
      facts({ trail: trail("review", "failed", { review: { detail: "Stopped here" } }) }),
    );
    expect(h).toEqual({ tone: "failed", text: "Stopped at Review: Stopped here", action: null });
  });

  it("offers the merge once everything is through", () => {
    const h = railHeadline(facts({ trail: trail("merge", "waiting_person"), pr: openPr }));
    expect(h).toEqual({
      tone: "done",
      text: "Ready to merge",
      action: { kind: "merge", label: "Merge" },
    });
  });

  it("says what still stands in the way of the merge", () => {
    const at = trail("merge", "waiting_person");
    const say = (pr: HeadlineFacts["pr"]) => railHeadline(facts({ trail: at, pr })).text;
    expect(say({ ...openPr, mergeable: "conflicting" })).toBe(
      "Can't merge: it has merge conflicts",
    );
    expect(say({ ...openPr, checks: "failure" })).toBe("Can't merge yet: CI is failing");
    expect(say({ ...openPr, checks: "pending" })).toBe("Waiting for CI to finish");
    expect(say({ ...openPr, state: "draft" })).toBe("Draft: mark it ready for review to merge");
  });

  it("offers to turn the checks back on, only where they can be", () => {
    const off = facts({
      trail: trail("implement", "passed", { gates: { state: "off" } }),
      checksOff: true,
    });
    expect(railHeadline(off)).toEqual({
      tone: "muted",
      text: "Checks are off for this session",
      action: null,
    });
    expect(railHeadline({ ...off, canTurnOnChecks: true }).action).toEqual({
      kind: "turn_on_checks",
      label: "Turn on",
    });
  });

  it("reads the gates running, a step waiting on you and an assumption", () => {
    const running = trail("gates", "checking", { gates: { detail: "Running Tests" } });
    expect(railHeadline(facts({ trail: running })).text).toBe("Gates running: Running Tests");
    const waiting = trail("merge", "waiting_person", { merge: { detail: "Your call" } });
    expect(railHeadline(facts({ trail: waiting })).text).toBe("Waiting on you at Merge: Your call");
    const assumed = trail("implement", "passed_assumed");
    expect(railHeadline(facts({ trail: assumed })).tone).toBe("waiting");
  });

  it("says merged, closed and done", () => {
    expect(railHeadline(facts({ pr: { ...openPr, state: "merged" } })).text).toBe("Merged");
    expect(railHeadline(facts({ pr: { ...openPr, state: "closed" } })).text).toBe(
      "Closed without merging",
    );
    const done = trail("merge", "passed").map((s) => ({ ...s, current: false }));
    expect(railHeadline(facts({ trail: done })).text).toBe("Done");
  });
});
