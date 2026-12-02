import { describe, expect, it } from "vitest";
import {
  mayHandInSpec,
  Session,
  SessionSpec,
  SessionSpecDecision,
  SessionSpecSubmission,
  specAllowsBuild,
  specBrief,
  WAITING_SPEC,
} from "../src";

describe("Spec first", () => {
  it("starts waiting, with empty defaults, and round-trips a proposed spec", () => {
    expect(WAITING_SPEC).toMatchObject({ state: "waiting", text: "", criteria: [], version: 0 });
    const spec: SessionSpec = {
      state: "proposed",
      text: "Add a CSV export",
      criteria: ["Returns text/csv"],
      version: 2,
      editedByUser: false,
      feedback: null,
      updatedAt: "2026-12-02T10:00:00.000Z",
      approvedAt: null,
    };
    expect(SessionSpec.parse(spec)).toEqual(spec);
  });

  it("needs a spec and at least one criterion to hand in or approve", () => {
    expect(SessionSpecSubmission.safeParse({ spec: "x", acceptanceCriteria: [] }).success).toBe(
      false,
    );
    expect(
      SessionSpecDecision.parse({ decision: "approve", version: 1, text: "x", criteria: ["a"] }),
    ).toMatchObject({ decision: "approve" });
    expect(
      SessionSpecDecision.safeParse({ decision: "request_changes", version: 1, feedback: " " })
        .success,
    ).toBe(false);
  });

  it("lets a session build only without a spec or once it is approved", () => {
    expect(specAllowsBuild(null)).toBe(true);
    expect(specAllowsBuild(WAITING_SPEC)).toBe(false);
    expect(specAllowsBuild({ ...WAITING_SPEC, state: "proposed" })).toBe(false);
    expect(specAllowsBuild({ ...WAITING_SPEC, state: "approved" })).toBe(true);
  });

  it("writes the brief the agent and the reviewer read, criteria numbered", () => {
    expect(specBrief({ text: "Spec", criteria: ["One", "Two"] })).toBe(
      "Spec\n\nAcceptance criteria:\n1. One\n2. Two",
    );
  });

  it("keeps a session without a spec parsing as before", () => {
    expect(Session.shape.spec.safeParse(undefined).success).toBe(true);
  });
});

describe("mayHandInSpec", () => {
  it("is for Spec first sessions and agent sessions a person started", () => {
    const user = { kind: "user" };
    expect(mayHandInSpec({ role: "agent", startedBy: user })).toBe(true);
    expect(mayHandInSpec({ role: "agent", startedBy: { kind: "pm" } })).toBe(false);
    expect(mayHandInSpec({ role: "agent", startedBy: { kind: "automation" } })).toBe(false);
    expect(mayHandInSpec({ role: "pm", startedBy: user })).toBe(false);
    expect(mayHandInSpec({ role: "agent", startedBy: { kind: "pm" }, spec: WAITING_SPEC })).toBe(
      true,
    );
  });
});
