import { describe, expect, it } from "vitest";
import {
  clarifyStanding,
  FactoryMechanical,
  FactoryMechanicalRequest,
  gateTrail,
  Interview,
  isMechanical,
  MECHANICAL_LABEL,
  mechanicalLine,
} from "../src";
import { ts } from "./fixtures";

/** The mechanical mark (§10.1): a feature that skips Clarify. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

describe("the mechanical mark", () => {
  it("round-trips a mark, with who handed it back", () => {
    const mark = roundTrip(FactoryMechanical, { by: "user", at: ts });
    expect(mark).toEqual({ by: "user", login: null, at: ts, clearedAt: null, clearedReason: null });
    expect(isMechanical({ mechanical: mark })).toBe(true);
    const back = roundTrip(FactoryMechanical, {
      ...mark,
      clearedAt: ts,
      clearedReason: "Needs a UI",
    });
    expect(isMechanical({ mechanical: back })).toBe(false);
    expect(isMechanical({ mechanical: null })).toBe(false);
    expect(FactoryMechanical.safeParse({ by: "analyst", at: ts }).success).toBe(false);
    expect(roundTrip(FactoryMechanicalRequest, { mechanical: false })).toEqual({
      mechanical: false,
    });
  });

  it("says in the pull request who marked it", () => {
    const at = ts;
    expect(mechanicalLine(FactoryMechanical.parse({ by: "user", login: "ana", at }))).toBe(
      "Marked mechanical by @ana: built without an interview.",
    );
    expect(mechanicalLine(FactoryMechanical.parse({ by: "label", at }))).toBe(
      `Marked mechanical with the \`${MECHANICAL_LABEL}\` label: built without an interview.`,
    );
    expect(mechanicalLine(FactoryMechanical.parse({ by: "user", at }))).toContain(
      "by a person in CodeFactory",
    );
  });

  it("skips Clarify on the rail from the start, and only while the mark holds", () => {
    const mechanical = FactoryMechanical.parse({ by: "label", at: ts });
    expect(clarifyStanding({ mechanical })).toEqual({
      state: "skipped",
      detail: "Mechanical: no interview",
    });
    const input = {
      type: "feature" as const,
      pr: null,
      builderSessionId: "b",
      reviewerSessionId: null,
      activeSessionId: "b",
      clarify: clarifyStanding({ mechanical }),
    };
    for (const step of ["queued", "analyze", "implement", "done"] as const)
      expect(gateTrail({ ...input, step }).find((s) => s.step === "clarify")?.state).toBe(
        "skipped",
      );
    // Handed back, it runs Clarify like any feature: nothing to say until it is asked.
    const back = { ...mechanical, clearedAt: ts, clearedReason: "x" };
    expect(clarifyStanding({ mechanical: back })).toBeNull();
    // A feature analyzed before Clarify existed skipped it.
    expect(clarifyStanding({ investigation: { outcome: "implement" } })?.state).toBe("skipped");
    const interview = Interview.parse({
      state: "closed",
      checklist: [],
      questions: [],
      askedAt: ts,
    });
    expect(clarifyStanding({ mechanical: back, interview })).toEqual({
      state: "passed",
      detail: "No questions",
    });
  });
});
