import type { FactoryItem } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_SONAR_ROUNDS,
  SONAR_SENT,
  sonarKey,
  sonarRoundDue,
} from "../src/services/factory/failures";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * Sonar issues a factory PR brought in are the factory's to fix, before anyone is handed the PR:
 * a protected area waits for green CI, Sonar's new issues get revise rounds past the usual limit
 * while each round changes the report, and a PR already waiting for a person goes back for them.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, lastMessageTo, enable, backlogItem } = factorySteps(() => env);

const PROTECTED = ["src/auth/login.ts", "test/login.test.ts"];

/** The builder of `id` opens its PR with red CI, Sonar reporting `report`, and ends its turn. */
async function openRed(id: string, report: string | null, files = PROTECTED) {
  const builder = item(id).builderSessionId as string;
  const pr = env.gh.openPr({ sessionId: builder, title: item(id).title, files, checks: "failure" });
  if (report) env.sonarReports.set(pr.ref.number, report);
  await env.setStatus(builder, "idle");
  return { pr, builder };
}

describe("Sonar issues on the factory's own PRs", () => {
  it("fixes them before a protected-area PR is handed to a person", async () => {
    env = createFactoryEnv();
    await enable();
    const created = backlogItem();
    await tick();
    const { pr, builder } = await openRed(created.id, "src/auth/login.ts:3 S1481: Remove x");
    await tick();
    expect(item(created.id)).toMatchObject({ stage: "building", attempts: 1 });
    expect(lastMessageTo(builder)).toContain("S1481");
    expect(env.inbox.find(`inbox:factory-escalated:${created.id}`)).toBeUndefined();

    // The fix turns CI green: now it is a person's to merge.
    env.sonarReports.delete(pr.ref.number);
    env.gh.push(pr, "fixed", [], "success");
    await env.setStatus(builder, "idle");
    await tick();
    expect(item(created.id)).toMatchObject({ stage: "escalated", failureKind: "stuck" });
  });

  it("keeps sending Sonar's new issues past the round limit, and stops when a round changes nothing", async () => {
    env = createFactoryEnv();
    await enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const created = backlogItem();
    await tick();
    const { pr, builder } = await openRed(created.id, "a.ts:1 S100: first", ["src/a.ts"]);
    await tick();
    expect(item(created.id)).toMatchObject({ stage: "building", attempts: 1 });
    expect(lastMessageTo(builder)).toContain("S100");

    // The round brought in a different issue: another round.
    env.sonarReports.set(pr.ref.number, "a.ts:9 S200: second");
    env.gh.push(pr, "round1", [], "failure");
    await env.setStatus(builder, "idle");
    await tick();
    expect(item(created.id)).toMatchObject({ stage: "building", attempts: 2 });
    expect(lastMessageTo(builder)).toContain("S200");

    // The next round left Sonar's report as it was: no more rounds.
    env.gh.push(pr, "round2", [], "failure");
    await env.setStatus(builder, "idle");
    await tick();
    expect(item(created.id).stage).toBe("failed");
    expect(item(created.id).attempts).toBe(2);
  });

  it("sends a PR already waiting for a person back when Sonar finds new issues on it", async () => {
    env = createFactoryEnv();
    await enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const created = backlogItem();
    await tick();
    // Red CI with nothing from Sonar and no rounds allowed: it fails, for a person.
    const { pr, builder } = await openRed(created.id, null, ["src/a.ts"]);
    await tick();
    expect(item(created.id).stage).toBe("failed");

    // Sonar's check reports issues on it now (read on the next owned re-check).
    env.sonarReports.set(pr.ref.number, "a.ts:4 S300: third");
    later(10 * 60_000);
    await tick();
    expect(item(created.id)).toMatchObject({
      stage: "verifying",
      note: expect.stringMatching(/Sonar found new issues/),
    });
    // Verification reads the red CI and sends the builder (archived with the item) Sonar's report.
    await tick();
    expect(item(created.id).attempts).toBe(1);
    expect(item(created.id).stage).toBe("building");
    expect(lastMessageTo(builder)).toContain("S300");
  });
});

describe("when Sonar gets a revise round past the limit", () => {
  const at = (attempts: number, sent?: string) =>
    ({ attempts, nudges: sent ? { [SONAR_SENT]: sent } : {} }) as unknown as FactoryItem;

  it("needs a new report, and stops at the backstop however the report changes", () => {
    expect(sonarRoundDue(at(3), null)).toBe(false);
    expect(sonarRoundDue(at(3), "x")).toBe(true);
    expect(sonarRoundDue(at(3, sonarKey("x")), "x")).toBe(false);
    expect(sonarRoundDue(at(3, sonarKey("x")), "y")).toBe(true);
    expect(sonarRoundDue(at(MAX_SONAR_ROUNDS), "y")).toBe(false);
  });
});
