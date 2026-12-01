import { describe, expect, it } from "vitest";
import {
  clarifyApplies,
  type GateTrailInput,
  gateTrail,
  SessionClarify,
  type SessionClarifyQuestion,
  SessionDetail,
  sessionClarifyStanding,
} from "../src";
import { sampleSession } from "./fixtures";

/** Clarify on a session's rail (§16.4, §16.5): where it applies, and each state it reads. */

const ISSUE = { number: 12, url: "https://github.com/a/b/issues/12" };
const github = (autonomyMode: "assisted" | "manual" | "software_factory" | "dark_factory") =>
  ({ kind: "github", autonomyMode }) as const;

const record = (
  question: Partial<SessionClarifyQuestion> | null,
  changedFirst = false,
): SessionClarify => ({
  question: question
    ? { status: "in_progress", decidedBy: null, changedAfter: false, ...question }
    : null,
  changedFirst,
});

const session = (patch: Partial<GateTrailInput>): GateTrailInput => ({
  type: "session",
  step: "implement",
  pr: null,
  builderSessionId: "s-1",
  reviewerSessionId: null,
  activeSessionId: "s-1",
  ...patch,
});
const marks = (patch: Partial<GateTrailInput>) =>
  gateTrail(session(patch)).map((s) => `${s.step}:${s.state}`);

describe("where Clarify applies", () => {
  it("is a session from an issue in an Assisted or Manual GitHub project", () => {
    expect(clarifyApplies({ issue: ISSUE }, github("assisted"))).toBe(true);
    expect(clarifyApplies({ issue: ISSUE }, github("manual"))).toBe(true);
    expect(clarifyApplies({ issue: ISSUE }, github("software_factory"))).toBe(false);
    expect(clarifyApplies({ issue: null }, github("assisted"))).toBe(false);
    expect(clarifyApplies({ issue: ISSUE }, { kind: "local", autonomyMode: "assisted" })).toBe(
      false,
    );
    expect(clarifyApplies({ issue: ISSUE }, undefined)).toBe(false);
  });
});

describe("the session's Clarify record", () => {
  it("round-trips", () => {
    for (const value of [
      record(null),
      record(null, true),
      record({ status: "completed", decidedBy: "pm", changedAfter: true }),
    ]) {
      expect(SessionClarify.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    }
    expect(SessionClarify.safeParse({ question: null }).success).toBe(false);
    // On the session's detail: absent from an older server's, null where Clarify doesn't apply.
    const detail = { session: sampleSession, usage: null, followups: null, startMeta: null };
    const base = { ...detail, queuedMessages: 0 };
    const clarify = record({ status: "completed", decidedBy: "user" });
    expect(SessionDetail.parse(JSON.parse(JSON.stringify({ ...base, clarify }))).clarify).toEqual(
      clarify,
    );
    expect(SessionDetail.parse({ ...base, clarify: null }).clarify).toBeNull();
    expect(SessionDetail.parse(base).clarify).toBeUndefined();
  });

  it("reads each state from what was recorded", () => {
    const state = (r: SessionClarify, hasPr = false) => sessionClarifyStanding(r, hasPr).state;
    expect(state(record(null))).toBe("working");
    expect(state(record(null, true))).toBe("skipped");
    // A pull request means the code changed, even with no file edit recorded.
    expect(state(record(null), true)).toBe("skipped");
    expect(state(record({}))).toBe("waiting");
    expect(state(record({ changedAfter: true }))).toBe("assumed");
    expect(state(record({}), true)).toBe("assumed");
    expect(state(record({ status: "completed", decidedBy: "user" }))).toBe("passed");
    expect(sessionClarifyStanding(record({ status: "completed", decidedBy: "pm" }), false)).toEqual(
      { state: "passed", detail: "The project manager answered" },
    );
    expect(state(record({ status: "cancelled" }))).toBe("skipped");
    expect(state(record({ status: "declined" }))).toBe("skipped");
  });
});

describe("Clarify on a session's trail", () => {
  it("is left out where the session has no Clarify input, so the rail reads as before", () => {
    expect(marks({})).toEqual([
      "implement:working",
      "gates:locked",
      "review:locked",
      "merge:locked",
    ]);
  });

  it("works at Clarify before the session asked or changed anything", () => {
    const clarify = sessionClarifyStanding(record(null), false);
    const trail = gateTrail(session({ step: "clarify", clarify }));
    expect(trail.map((s) => `${s.step}:${s.state}`)).toEqual([
      "clarify:working",
      "implement:locked",
      "gates:locked",
      "review:locked",
      "merge:locked",
    ]);
    // The session asks its questions itself, so its Clarify links the session.
    expect(trail[0]).toMatchObject({ worker: "agent", sessionId: "s-1", current: true });
    expect(trail[0]?.detail).toBe("No question asked yet");
  });

  it("waits on the person while the question is open", () => {
    const clarify = sessionClarifyStanding(record({}), false);
    const trail = gateTrail(session({ step: "clarify", clarify }));
    expect(trail[0]).toMatchObject({ state: "waiting_person", detail: "Waiting for your answer" });
    expect(trail[1]?.state).toBe("locked");
  });

  it("passes once answered, on an assumption when built while it was open", () => {
    const answered = sessionClarifyStanding(record({ status: "completed" }), false);
    expect(marks({ clarify: answered })[0]).toBe("clarify:passed");
    const open = sessionClarifyStanding(record({ changedAfter: true }), false);
    expect(marks({ clarify: open })[0]).toBe("clarify:passed_assumed");
  });

  it("is Skipped where the session built without asking, wherever the work is", () => {
    const clarify = sessionClarifyStanding(record(null, true), false);
    expect(marks({ clarify })).toEqual([
      "clarify:skipped",
      "implement:working",
      "gates:locked",
      "review:locked",
      "merge:locked",
    ]);
    const pr = { state: "open" as const };
    expect(marks({ step: "review", pr, gates: "passed", clarify })[0]).toBe("clarify:skipped");
  });
});
