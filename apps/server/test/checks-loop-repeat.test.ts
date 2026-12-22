import type { CheckResult, CheckRunData } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { ChecksLoopDeps } from "../src/services/sessions/checks-loop";
import { checksStoppedBody, checksStoppedInboxId } from "../src/services/sessions/checks-stopped";
import { failureSignature } from "../src/services/sessions/gate-runs";
import { CHECKS, type ChecksEnv, createChecksEnv, fail, until, user } from "./support/checks-env";

/**
 * Checks that fail the same way two rounds in a row end "keep going until checks pass" early
 * (§9 Gates, `sessions.stopOnRepeatedFailure`), as the round cap would: the round left changed
 * nothing about the failure, so another would likely repeat it.
 */

let c: ChecksEnv;
afterEach(async () => {
  await c.close();
});

/** The env, with the switch as the server reads it from settings. */
function withSwitch(on: boolean, opts: Parameters<typeof createChecksEnv>[0] = {}): ChecksEnv {
  const env = createChecksEnv(opts);
  (env.loop as unknown as { deps: ChecksLoopDeps }).deps.stopOnRepeat = () => on;
  return env;
}

const rounds = () => c.sends().flatMap((s) => (s.checksRound ? [s.checksRound] : []));

describe("checks that fail the same way two rounds in a row", () => {
  it("end the rounds early, say why on the card and in the inbox, and mark the session", async () => {
    c = withSwitch(true, { reportStops: true });
    // Only a duration and a line number change between the runs.
    c.script.set("pnpm test", [
      fail("FAIL src/a.test.ts:12\nexpected 1 to be 2 (35 ms)"),
      fail("FAIL src/a.test.ts:14\nexpected 1 to be 2 (41 ms)"),
    ]);
    const id = c.newSession(CHECKS);
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u2")?.data.outcome === "cap_reached");
    // One round was sent; its run failed as the first did, so no second round went out.
    expect(rounds()).toEqual([1]);
    expect(c.card(id, "u2")?.data.repeated).toBe(true);
    expect(c.env.repo.get(id).checks).toMatchObject({ round: 1, capReached: true, repeated: true });
    const item = c.env.inbox.find(checksStoppedInboxId(id));
    expect(item?.body).toMatch(/failed the same way two rounds in a row/);
    expect(item?.body).toMatch(/expected 1 to be 2/);
  });

  it("keep going while the failure changes, up to the cap as before", async () => {
    c = withSwitch(true);
    c.script.set("pnpm test", [
      fail("3 failed: a, b, c"),
      fail("2 failed: b, c"),
      fail("1 failed: c"),
    ]);
    const id = c.newSession(CHECKS);
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u4")?.data.outcome === "cap_reached");
    expect(rounds()).toEqual([1, 2, 3]);
    expect(c.card(id, "u4")?.data.repeated).toBeUndefined();
    expect(c.env.repo.get(id).checks?.repeated).toBeUndefined();
  });

  it("use every round with the switch off", async () => {
    c = withSwitch(false);
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession(CHECKS);
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u4")?.data.outcome === "cap_reached");
    expect(rounds()).toEqual([1, 2, 3]);
    expect(c.card(id, "u4")?.data.repeated).toBeUndefined();
  });

  it("start counting again when a person sends a message, and the early stop is cleared", async () => {
    c = withSwitch(true);
    c.script.set("pnpm test", [fail("still broken")]);
    const id = c.newSession(CHECKS);
    c.turn(id, user("Add the feature"));
    await until(() => c.card(id, "u2")?.data.outcome === "cap_reached");
    await c.sessions.send(id, { input: user("Try again"), whenBusy: "queue" }, "user");
    await until(() => c.env.repo.get(id).checks?.capReached !== true);
    expect(c.env.repo.get(id).checks?.repeated).toBeUndefined();
  });
});

describe("the failure fingerprint", () => {
  const failed = (output: string, name = "pnpm test"): CheckResult => ({
    command: name,
    status: "failed",
    exitCode: 1,
    durationMs: 10,
    output,
  });

  it("ignores numbers, colours and spacing, and tells different failures apart", () => {
    const a = failureSignature([failed("\x1b[31mFAIL\x1b[0m line 12  (35 ms)")]);
    expect(failureSignature([failed("FAIL line 99 (2 ms)")])).toBe(a);
    expect(failureSignature([failed("FAIL other.test.ts")])).not.toBe(a);
    expect(failureSignature([failed("FAIL line 12", "pnpm lint")])).not.toBe(a);
  });

  it("puts what the agent last said it did in the stop item, cut short", () => {
    const data: CheckRunData = {
      round: 1,
      maxRounds: 3,
      checks: [failed("boom")],
      outcome: "cap_reached",
      repeated: true,
    };
    const body = checksStoppedBody(data, false, `Changed the parser.\n\n${"x".repeat(600)}`);
    expect(body).toMatch(/What the agent last said it did: Changed the parser\. x+…/);
    expect(checksStoppedBody(data)).not.toMatch(/What the agent last said/);
  });
});
