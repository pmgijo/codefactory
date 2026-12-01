import type { ModelTiers, ProviderInfo } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  builderStep,
  projectTiers,
  startedOn,
  stepModel,
  tuningTiers,
  wantedForStep,
} from "../src/services/factory/tier-choice";
import { reviewerFor, reviewerPick } from "../src/services/pr-gates/auto-review";

const strong = { provider: "claude", model: "opus" };
const mid = { provider: "claude", model: "sonnet" };
const small = { provider: "codex", model: "mini" };
const all: ModelTiers = { strong, mid, small };
const none: ModelTiers = { strong: null, mid: null, small: null };
const role = { provider: "auto", model: null };

describe("which tier a step belongs to", () => {
  it("follows the step, and small work is small by type", () => {
    expect(stepModel("analyze", { tiers: all, enabled: true }).tier).toBe("strong");
    expect(stepModel("implement_feature", { tiers: all, enabled: true }).tier).toBe("mid");
    expect(stepModel("implement_small", { tiers: all, enabled: true }).tier).toBe("small");
    expect(stepModel("gate_fix", { tiers: all, enabled: true }).tier).toBe("small");
    expect(stepModel("review", { tiers: all, enabled: true }).tier).toBe("strong");
    const done = { kind: "analysis" } as never;
    expect(builderStep({ type: "docs", investigation: null })).toBe("implement_small");
    expect(builderStep({ type: "bug", investigation: null })).toBe("implement_small");
    expect(builderStep({ type: "feature", investigation: null })).toBe("analyze");
    expect(builderStep({ type: "feature", investigation: done })).toBe("implement_feature");
    // Before types existed: built like a feature, to its criteria.
    expect(builderStep({ type: null, investigation: null })).toBe("implement_feature");
  });
});

describe("a project that sets nothing is unchanged", () => {
  it("every step wants what the role wanted, with no tier recorded as chosen", () => {
    for (const settings of [
      { tiers: null, enabled: true },
      { tiers: none, enabled: true },
      projectTiers({}),
      tuningTiers({ tiers: none, tiersEnabled: true }),
    ]) {
      for (const step of [
        "analyze",
        "implement_feature",
        "implement_small",
        "gate_fix",
        "review",
      ] as const) {
        const { wanted, picked } = wantedForStep(step, role, settings);
        expect(wanted).toEqual(role);
        expect(picked.model).toBeNull();
      }
    }
  });

  it("the same holds with every tier set and the switch off", () => {
    const off = { tiers: all, enabled: false };
    expect(
      wantedForStep("implement_feature", { provider: "codex", model: "x" }, off).wanted,
    ).toEqual({
      provider: "codex",
      model: "x",
    });
    expect(projectTiers({ tiers: { tiers: all, enabled: false } }).enabled).toBe(false);
  });
});

describe("a tier that is set", () => {
  it("is wanted for its step, and the unset tiers fall back to the role", () => {
    const settings = { tiers: { ...none, mid }, enabled: true };
    expect(wantedForStep("implement_feature", role, settings).wanted).toEqual(mid);
    expect(wantedForStep("implement_small", role, settings).wanted).toEqual(role);
    expect(wantedForStep("review", role, settings).wanted).toEqual(role);
  });

  it("is recorded as chosen only when the turn got exactly it", () => {
    const picked = stepModel("implement_feature", { tiers: all, enabled: true });
    expect(startedOn(picked, mid, mid)).toMatchObject({
      step: "implement_feature",
      tier: "mid",
      ranOn: "mid",
      outcome: "chosen",
      model: "sonnet",
    });
    // The provider was unavailable and another took it: the tier did not decide where it ran.
    const fallback = startedOn(picked, mid, { provider: "codex", model: null });
    expect(fallback.outcome).toBe("unset");
    expect(fallback.model).toBeNull();
  });
});

const info = (id: string, readOnly = true) =>
  ({ id, capabilities: { readOnly } }) as unknown as ProviderInfo;

describe("the default review of a person's session", () => {
  const providers = [info("claude"), info("codex")];
  const everything = () => true;

  it("is chosen as before when the project sets nothing, with nothing recorded", () => {
    const session = { provider: "claude" };
    expect(reviewerPick(session, {}, providers, everything)).toEqual({
      provider: reviewerFor(session, providers, everything),
      model: null,
    });
    const off = { tiers: { tiers: { ...none, strong }, enabled: false } };
    expect(reviewerPick(session, off, providers, everything)).toEqual({
      provider: "codex",
      model: null,
    });
  });

  it("runs on the project's strong tier when it can review now, and records it", () => {
    const project = { tiers: { tiers: { ...none, strong: small }, enabled: true } };
    const pick = reviewerPick({ provider: "claude" }, project, providers, everything);
    expect(pick).toMatchObject({ provider: "codex", model: "mini" });
    expect(pick?.tier).toMatchObject({ step: "review", tier: "strong", outcome: "chosen" });
  });

  it("falls back to the usual reviewer, and records that the tier did not decide it", () => {
    const project = { tiers: { tiers: { ...none, strong }, enabled: true } };
    const pick = reviewerPick({ provider: "claude" }, project, providers, (p) => p !== "claude");
    expect(pick).toMatchObject({ provider: "codex", model: null });
    expect(pick?.tier?.outcome).toBe("unset");
    const noReadOnly = [info("claude", false), info("codex")];
    expect(reviewerPick({ provider: "codex" }, project, noReadOnly, everything)?.provider).toBe(
      "codex",
    );
    expect(reviewerPick({ provider: "codex" }, project, [], everything)).toBeNull();
  });
});
