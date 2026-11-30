import type { FactoryTuningPatch } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

// A model per step (§15.4), choosing: the factory's builder and reviewer start on the tier of
// their step when the factory set one, and on the role's choice, exactly as before, when it
// set none. The turn's message records the tier only when one was in play.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, backlogItem, openPr } = factorySteps(() => env);

const mid = { provider: "codex", model: "mini" };
const strong = { provider: "claude", model: "opus" };

/** The first message of the builder started for the item (`issue:3`). */
const builderStart = () => env.starts.find((s) => s.workKey === "issue:3");
const reviewerStart = () => env.starts.find((s) => s.workKey?.startsWith("factory:review:"));

async function build(tuning: FactoryTuningPatch = {}) {
  enable("software_factory", { tuning });
  const created = backlogItem();
  await tick();
  return created.id;
}

describe("the factory's builder", () => {
  it("is started as it always was when the factory sets no tier, with no tier recorded", async () => {
    env = createFactoryEnv();
    const id = await build();
    expect(item(id).stage).toBe("building");
    expect(builderStart()?.provider).toBe("auto");
    expect(builderStart()?.model).toBeUndefined();
    expect(builderStart()?.input?.tier).toBeUndefined();
  });

  it("is started as it always was when tiers are set and switched off", async () => {
    env = createFactoryEnv();
    await build({ tiers: { mid, strong: null, small: null }, tiersEnabled: false });
    expect(builderStart()?.provider).toBe("auto");
    expect(builderStart()?.input?.tier).toBeUndefined();
  });

  it("starts a feature's implementation on the mid tier and records it", async () => {
    env = createFactoryEnv();
    const id = await build({ tiers: { mid, strong: null, small: null } });
    expect(item(id).stage).toBe("building");
    expect(builderStart()?.provider).toBe("codex");
    expect(builderStart()?.model).toBe("mini");
    expect(builderStart()?.input?.tier).toMatchObject({
      step: "implement_feature",
      tier: "mid",
      ranOn: "mid",
      outcome: "chosen",
      model: "mini",
    });
  });

  it("leaves a step whose tier is unset on the role's choice", async () => {
    env = createFactoryEnv();
    // Only the small tier is set; a feature's implementation is mid.
    await build({ tiers: { small: mid, mid: null, strong: null } });
    expect(builderStart()?.provider).toBe("auto");
    expect(builderStart()?.input?.tier).toBeUndefined();
  });

  it("records that the tier did not decide it when its provider was unavailable", async () => {
    env = createFactoryEnv();
    env.rateLimits.push({
      provider: "codex",
      status: "limited",
      resetsAt: new Date(env.now().getTime() + 30 * 3_600_000).toISOString(),
      observedAt: env.now().toISOString(),
    });
    await build({ tiers: { mid, strong: null, small: null } });
    expect(builderStart()?.provider).toBe("claude");
    expect(builderStart()?.input?.tier).toMatchObject({ tier: "mid", outcome: "unset" });
  });
});

describe("the factory's reviewer", () => {
  it("reviews as it always did when no tier is set", async () => {
    env = createFactoryEnv();
    const id = await build();
    await openPr(id);
    await tick();
    expect(reviewerStart()?.provider).toBe("codex");
    expect(reviewerStart()?.input?.tier).toBeUndefined();
  });

  it("reviews on the strong tier when one is set, and records it", async () => {
    env = createFactoryEnv();
    // The builder is on the mid tier (codex), so the strong tier (claude) is another provider.
    const id = await build({ tiers: { mid, strong, small: null } });
    await openPr(id);
    await tick();
    expect(reviewerStart()?.provider).toBe("claude");
    expect(reviewerStart()?.model).toBe("opus");
    expect(reviewerStart()?.input?.tier).toMatchObject({
      step: "review",
      tier: "strong",
      outcome: "chosen",
      model: "opus",
    });
  });
});
