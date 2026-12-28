import type { StudioChange, StudioDebateTurn, StudioDoc } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { disputed, verdictSummary, verdictsOf } from "../src/components/studio/review-model";

const turn = (t: Partial<StudioDebateTurn>): StudioDebateTurn =>
  ({
    id: Math.random().toString(36),
    status: "done",
    line: "",
    verdict: null,
    ...t,
  }) as StudioDebateTurn;

const docWith = (debate: StudioDebateTurn[]) =>
  ({ scans: [{ id: "run", debate }], domains: [], evidence: [] }) as unknown as StudioDoc;
const change = { runId: "run", capabilityId: "cap", op: "edit-capability" } as StudioChange;

describe("Review specialist verdicts", () => {
  it("counts a first-round concern the revision settled as agreement, and ignores the map's debate", () => {
    const doc = docWith([
      turn({ step: "critique", who: "policy", capabilityId: null, verdict: "object" }),
      turn({ step: "critique", who: "policy", capabilityId: "cap", verdict: "concern" }),
      turn({ step: "critique", who: "experience", capabilityId: "cap", verdict: "agree" }),
      turn({ step: "revise", who: "lead", capabilityId: "cap" }),
    ]);
    expect(verdictsOf(doc, change).map((v) => v.verdict)).toEqual(["agree", "agree"]);
    expect(disputed(doc, change)).toBe(false);
  });

  it("keeps a concern still open after the second round", () => {
    const doc = docWith([
      turn({ step: "critique", who: "policy", capabilityId: "cap", verdict: "concern" }),
      turn({ step: "critique", who: "users", capabilityId: "cap", verdict: "agree" }),
      turn({ step: "revise", who: "lead", capabilityId: "cap" }),
      turn({ step: "respond", who: "policy", capabilityId: "cap", verdict: "concern", round: 2 }),
    ]);
    expect(disputed(doc, change)).toBe(true);
    expect(verdictSummary(verdictsOf(doc, change))).toBe("1 agree, 1 still has concerns");
  });
});
