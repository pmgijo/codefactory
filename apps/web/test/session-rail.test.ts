import {
  type GateTrailInput,
  gateTrail,
  type PrGatesResponse,
  type Session,
  type SessionClarify,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  carriesWork,
  NO_GATES_DETAIL,
  type SessionRailFacts,
  sessionTrailInput,
} from "@/lib/session-rail";

/**
 * A session's work as the gate trail reads it (§16.4): where it stands between Implement, Gates,
 * Review and Merge, in every mode, with gates that are off shown as Off and never as missing.
 */

const GATE = { command: "pnpm test", name: "Tests", stage: "pr" as const };
const checks = (over: Partial<NonNullable<Session["checks"]>> = {}) => ({
  commands: [GATE],
  untilPass: true,
  maxRounds: 3,
  ...over,
});
const PR = { number: 7, url: "https://github.com/a/b/pull/7", state: "open" as const };
const standing = (
  state: PrGatesResponse["standing"]["state"],
  detail: string | null = null,
): PrGatesResponse => ({ record: null, standing: { state, head: "abc1234", detail } });

type Over = Partial<Omit<SessionRailFacts, "session">> & {
  session?: Partial<SessionRailFacts["session"]>;
};

function facts(over: Over): SessionRailFacts {
  const { session, ...rest } = over;
  return {
    session: {
      id: "s1",
      status: "idle",
      autonomy: "auto",
      role: "agent",
      checks: checks(),
      pr: null,
      ...session,
    },
    project: { autonomyMode: "assisted" },
    gates: null,
    reviewing: false,
    reviewSessionId: null,
    ...rest,
  } as SessionRailFacts;
}
const input = (over: Over): GateTrailInput => sessionTrailInput(facts(over));
const marks = (over: Over) => gateTrail(input(over)).map((s) => `${s.step}:${s.state}`);

describe("which sessions carry work", () => {
  it("is an agent that can change code", () => {
    expect(carriesWork({ role: "agent", autonomy: "auto" })).toBe(true);
    expect(carriesWork({ role: "agent", autonomy: "read_only" })).toBe(false);
    expect(carriesWork({ role: "pm", autonomy: "auto" })).toBe(false);
    expect(carriesWork({ role: "orchestrator", autonomy: "auto" })).toBe(false);
  });
});

describe("before a pull request", () => {
  it("is at Implement, its gates still locked, until the turn gates have run", () => {
    expect(marks({})).toEqual([
      "implement:working",
      "gates:locked",
      "review:locked",
      "merge:locked",
    ]);
  });

  it("shows the last turn's run: passed, or failed", () => {
    const run = (failing: string[]) => ({ failing, checkpoint: 1 });
    expect(marks({ session: { checks: checks({ lastRun: run([]) }) } })[1]).toBe("gates:passed");
    const failed = checks({ lastRun: run(["pnpm test"]) });
    expect(marks({ session: { checks: failed } })[1]).toBe("gates:failed");
  });

  it("shows gates that are off as Off from the start, never as missing", () => {
    const off = { session: { checks: checks({ untilPass: false }) } };
    expect(marks(off)[1]).toBe("gates:off");
    expect(gateTrail(input(off))[1]?.detail).toBe("Switched off: nothing checked this work");
    // A project with no gates at all is skipped, which is not Off.
    expect(marks({ session: { checks: checks({ commands: [] }) } })[1]).toBe("gates:skipped");
  });
});

describe("with a pull request", () => {
  it("holds the work at Gates while they run or wait, and says what they wait for", () => {
    const wait = standing("waiting", "Its commits have to be pushed before the gates run");
    expect(marks({ session: { pr: PR }, gates: wait })).toEqual([
      "implement:passed",
      "gates:checking",
      "review:locked",
      "merge:locked",
    ]);
    const trail = gateTrail(input({ session: { pr: PR }, gates: wait }));
    expect(trail[1]?.detail).toBe("Its commits have to be pushed before the gates run");
    expect(trail[1]?.current).toBe(true);
    const running = standing("running", "Running Tests");
    expect(marks({ session: { pr: PR }, gates: running })[1]).toBe("gates:checking");
  });

  it("holds it at Gates when they failed, with the reason", () => {
    const red = standing("failed", "`Tests` failed (exit 1).");
    expect(marks({ session: { pr: PR }, gates: red })[1]).toBe("gates:failed");
    expect(gateTrail(input({ session: { pr: PR }, gates: red }))[1]?.detail).toBe(
      "`Tests` failed (exit 1).",
    );
  });

  it("goes to Review once they passed, and to the person's Merge after it", () => {
    const green = standing("passed");
    // The default review is on in an Assisted project and hasn't started: the work is at Review.
    expect(marks({ session: { pr: PR }, gates: green })).toEqual([
      "implement:passed",
      "gates:passed",
      "review:working",
      "merge:locked",
    ]);
    // A review is running in the session's folder: it is the reviewer who works.
    const reviewing = {
      session: { pr: PR },
      gates: green,
      reviewing: true,
      reviewSessionId: "r1",
    };
    expect(gateTrail(input(reviewing))[2]).toMatchObject({
      state: "working",
      sessionId: "r1",
      worker: "reviewer",
    });
    // The review ended: the merge is the person's.
    const reviewed = { session: { pr: PR }, gates: green, reviewSessionId: "r1" };
    expect(marks(reviewed)).toEqual([
      "implement:passed",
      "gates:passed",
      "review:passed",
      "merge:waiting_person",
    ]);
  });

  it("shows the review as skipped where it is off, and as passed where one was asked for", () => {
    const manual = { project: { autonomyMode: "manual" as const } };
    const done = { session: { pr: PR }, gates: standing("passed"), ...manual };
    expect(marks(done)).toEqual([
      "implement:passed",
      "gates:passed",
      "review:skipped",
      "merge:waiting_person",
    ]);
    // A person asked for a review in a Manual project: it counts.
    expect(marks({ ...done, reviewSessionId: "r1" })[2]).toBe("review:passed");
    // The project says so itself.
    const on = { project: { autonomyMode: "manual" as const, sessionReview: true } };
    expect(marks({ ...done, ...on })[2]).toBe("review:working");
  });

  it("shows gates that are off as Off, and merged or closed work at its end", () => {
    const off = marks({
      session: { pr: PR },
      gates: standing("off", "Checks are switched off"),
    });
    expect(off[1]).toBe("gates:off");
    const mergedPr = { ...PR, state: "merged" as const };
    const merged = marks({ session: { pr: mergedPr }, gates: standing("passed") });
    expect(merged.every((m) => m.endsWith(":passed") || m.endsWith(":skipped"))).toBe(true);
    const closedPr = { ...PR, state: "closed" as const };
    const closed = marks({ session: { pr: closedPr }, gates: standing("failed") });
    expect(closed.some((m) => m.endsWith(":failed"))).toBe(true);
  });

  it("falls back to the session alone from a server that doesn't know the gates", () => {
    // 404 from an older server: no gates, so the last turn's run stands in.
    const run = checks({ lastRun: { failing: [], checkpoint: 1 } });
    expect(marks({ session: { pr: PR, checks: run }, gates: null })[1]).toBe("gates:passed");
  });
});

describe("Clarify, for a session from an issue (§16.5)", () => {
  const asked = (patch: Partial<NonNullable<SessionClarify["question"]>> = {}): SessionClarify => ({
    question: { status: "in_progress", decidedBy: null, changedAfter: false, ...patch },
    changedFirst: false,
  });

  it("has no Clarify step where the session has no Clarify record", () => {
    expect(marks({ clarify: null })[0]).toBe("implement:working");
  });

  it("is at Clarify before anything was asked or changed, and waits on you while asked", () => {
    const fresh = { question: null, changedFirst: false };
    expect(marks({ clarify: fresh }).slice(0, 2)).toEqual(["clarify:working", "implement:locked"]);
    expect(marks({ clarify: asked() }).slice(0, 2)).toEqual([
      "clarify:waiting_person",
      "implement:locked",
    ]);
  });

  it("moves to Implement once answered, built while open, or built without asking", () => {
    expect(marks({ clarify: asked({ status: "completed" }) }).slice(0, 2)).toEqual([
      "clarify:passed",
      "implement:working",
    ]);
    expect(marks({ clarify: asked({ changedAfter: true }) })[0]).toBe("clarify:passed_assumed");
    expect(marks({ clarify: { question: null, changedFirst: true } })[0]).toBe("clarify:skipped");
    // A pull request means code changed, even with no file edit recorded.
    const pr = { session: { pr: PR }, clarify: { question: null, changedFirst: false } };
    expect(marks(pr)[0]).toBe("clarify:skipped");
  });
});

describe("a project that defines no gates", () => {
  it("reads Skipped with the reason, before and after its pull request, never Off", () => {
    const none = { session: { checks: null } };
    expect(marks(none)[1]).toBe("gates:skipped");
    expect(gateTrail(input(none))[1]?.detail).toBe(NO_GATES_DETAIL);

    // The server calls a pull request nothing gated "off": with no gates, that is still Skipped.
    const withPr = { session: { checks: null, pr: PR }, gates: standing("off") };
    expect(marks(withPr)[1]).toBe("gates:skipped");
    expect(gateTrail(input(withPr))[1]?.detail).toBe(NO_GATES_DETAIL);
  });
});
