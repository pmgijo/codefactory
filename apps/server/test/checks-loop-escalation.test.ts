import type { Session, TurnTier } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { ChecksLoopDeps } from "../src/services/sessions/checks-loop";
import {
  CHECKS,
  type ChecksEnv,
  createChecksEnv,
  fail,
  pass,
  until,
  user,
} from "./support/checks-env";

/**
 * The one escalation at the round cap (§15.4 rule 1): the loop asks the server once when the
 * gates still fail at the cap. A tier back means one more round, carrying it; nothing back (a
 * session a person started, no tier above) ends at the cap as it always did.
 */

let c: ChecksEnv;
afterEach(async () => {
  await c.close();
});

/**
 * The env builds its loop itself and doesn't take the server's escalation hook, so the hook is
 * set on the loop's own dependencies here (this file only; the shared env stays as it is).
 */
function withEscalation(escalate: (session: Session) => Promise<TurnTier | null>): ChecksEnv {
  const env = createChecksEnv();
  (env.loop as unknown as { deps: ChecksLoopDeps }).deps.escalate = escalate;
  return env;
}

const up: TurnTier = {
  step: "gate_fix",
  tier: "mid",
  ranOn: "strong",
  outcome: "escalated",
  model: "opus",
  contextBefore: 31_000,
};
const rounds = () => c.sends().flatMap((s) => (s.checksRound ? [s.checksRound] : []));

describe("the checks loop at its round cap", () => {
  it("asks for no escalation of a session nobody answers for, and stops at the cap as before", async () => {
    c = createChecksEnv();
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 2 });
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u3")?.data.outcome === "cap_reached");
    expect(rounds()).toEqual([1, 2]);
    expect(c.env.repo.get(id).checks).toMatchObject({ round: 2, capReached: true });
    expect(c.env.repo.get(id).checks?.escalated).toBeUndefined();
  });

  it("stops at the cap when the server says nothing escalates", async () => {
    const asked: string[] = [];
    c = withEscalation(async (s: Session) => {
      asked.push(s.id);
      return null;
    });
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 2 });
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u3")?.data.outcome === "cap_reached");
    expect(asked).toEqual([id]);
    expect(rounds()).toEqual([1, 2]);
    expect(c.env.repo.get(id).checks).toMatchObject({ capReached: true });
  });

  it("sends one more round carrying the escalation, then stops at the cap if it still fails", async () => {
    let asked = 0;
    c = withEscalation(async () => {
      asked += 1;
      return up;
    });
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 2 });
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u4")?.data.outcome === "cap_reached");
    // Rounds 1 and 2 as before, then one more: round 3, the escalated one.
    expect(rounds()).toEqual([1, 2, 3]);
    const sent = c.sends();
    expect(sent[0]?.tier).toBeUndefined();
    expect(sent[1]?.tier).toBeUndefined();
    expect(sent[2]?.tier).toEqual(up);
    // Asked once: the round after it that still fails is the cap, whatever the server would say.
    expect(asked).toBe(1);
    expect(c.env.repo.get(id).checks).toMatchObject({ escalated: true, capReached: true });
  });

  it("a passing escalated round ends the loop as any pass does", async () => {
    c = withEscalation(async () => up);
    c.script.set("pnpm test", [fail("a"), fail("b"), fail("c"), pass()]);
    const id = c.newSession({ ...CHECKS, maxRounds: 2 });
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u4")?.data.outcome === "passed");
    expect(rounds()).toEqual([1, 2, 3]);
    expect(c.env.repo.get(id).checks?.capReached).toBeUndefined();
  });

  it("gives the escalation back when a person starts the count again", async () => {
    c = withEscalation(async () => up);
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession({ ...CHECKS, maxRounds: 1 });
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u3")?.data.outcome === "cap_reached");
    expect(c.env.repo.get(id).checks?.escalated).toBe(true);
    await c.sessions.send(id, { input: user("Try again"), whenBusy: "queue" }, "user");
    await until(() => c.env.repo.get(id).checks?.escalated === undefined);
    expect(c.env.repo.get(id).checks?.capReached).toBeUndefined();
  });
});
