import { describe, expect, it } from "vitest";
import {
  applyProjectTiersPatch,
  FactoryScorecard,
  FactoryTuning,
  FactoryTuningPatch,
  MODEL_TIER_ORDER,
  ModelTier,
  ModelTiers,
  nextTierUp,
  Project,
  ProjectTiers,
  ProjectTiersPatch,
  ProviderCapabilities,
  STEP_TIER,
  SwitchedTurn,
  TIER_STEP_LABEL,
  TierScorecardRow,
  TierStep,
  TurnTier,
  tiersInUse,
  UpdateProjectRequest,
  UserInput,
} from "../src";

/**
 * A model per step (§15.4). Every tier is unset by default, and a project that sets nothing
 * parses and behaves as it did: each new field is optional or defaulted to "not set".
 */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const ts = "2026-11-30T10:00:00.000Z";
const project = {
  id: "p1",
  kind: "local",
  name: "app",
  slug: "app",
  path: "/code/app",
  isGitRepo: true,
  defaultBranch: "main",
  defaultProvider: null,
  defaultModel: null,
  defaultEffort: null,
  autonomy: null,
  autonomyMode: "assisted",
  timezone: null,
  pinned: false,
  sortOrder: 0,
  createdAt: ts,
  updatedAt: ts,
  archivedAt: null,
};

describe("the tiers", () => {
  it("are three, cheapest first, and an escalation moves up the list", () => {
    expect(ModelTier.options).toEqual(["strong", "mid", "small"]);
    expect(MODEL_TIER_ORDER).toEqual(["small", "mid", "strong"]);
    expect(nextTierUp("small")).toBe("mid");
    expect(nextTierUp("mid")).toBe("strong");
    expect(nextTierUp("strong")).toBeNull();
  });

  it("are all unset by default, and a model with no id is the provider's default", () => {
    expect(ModelTiers.parse({})).toEqual({ strong: null, mid: null, small: null });
    expect(ProjectTiers.parse({})).toEqual({
      tiers: { strong: null, mid: null, small: null },
      enabled: true,
    });
    expect(ModelTiers.parse({ small: { provider: "claude" } }).small).toEqual({
      provider: "claude",
      model: null,
    });
    const set = { small: { provider: "claude", model: "haiku" } };
    expect(roundTrip(ModelTiers, set).small).toEqual(set.small);
    expect(ModelTiers.safeParse({ small: { provider: "Not A Provider" } }).success).toBe(false);
    expect(ModelTiers.safeParse({ small: { provider: "claude", model: "" } }).success).toBe(false);
  });

  it("are in use only when one is set and the switch is on", () => {
    expect(tiersInUse(ModelTiers.parse({}))).toBe(false);
    expect(tiersInUse(null)).toBe(false);
    expect(tiersInUse(undefined)).toBe(false);
    const one = ModelTiers.parse({ mid: { provider: "codex", model: null } });
    expect(tiersInUse(one)).toBe(true);
    expect(tiersInUse(one, false)).toBe(false);
  });

  it("give each step the tier §15.4 gives it", () => {
    expect(TierStep.options).toEqual([
      "analyze",
      "implement_feature",
      "implement_small",
      "gate_fix",
      "review",
    ]);
    expect(STEP_TIER).toEqual({
      analyze: "strong",
      implement_feature: "mid",
      implement_small: "small",
      gate_fix: "small",
      review: "strong",
    });
    for (const step of TierStep.options) expect(TIER_STEP_LABEL[step].length).toBeGreaterThan(0);
  });
});

describe("a project that sets nothing", () => {
  it("parses as it did, with no tiers at all, and the new fields stay absent", () => {
    const parsed = Project.parse(project);
    expect(parsed.tiers).toBeUndefined();
    expect(roundTrip(Project, project).tiers).toBeUndefined();
    expect(tiersInUse(parsed.tiers?.tiers, parsed.tiers?.enabled)).toBe(false);
    // The review switch beside it is just as optional.
    expect(parsed.sessionReview).toBeUndefined();
  });

  it("has a factory tuning with every tier unset, so a saved loop parses unchanged", () => {
    const tuning = FactoryTuning.parse({});
    expect(tuning.tiers).toEqual({ strong: null, mid: null, small: null });
    expect(tuning.tiersEnabled).toBe(true);
    expect(tiersInUse(tuning.tiers, tuning.tiersEnabled)).toBe(false);
    // A tuning from before tiers (no such keys) fills them as unset.
    const { tiers: _t, tiersEnabled: _e, ...before } = tuning;
    expect(FactoryTuning.parse(before).tiers).toEqual(tuning.tiers);
    // And the patch saves one knob without resetting the others.
    expect(FactoryTuningPatch.parse({ builderModel: "opus" })).toEqual({ builderModel: "opus" });
  });

  it("sends and reads no tier on a message, a turn or a scorecard from before tiers", () => {
    expect(UserInput.parse({ text: "hi" }).tier).toBeUndefined();
    expect(UpdateProjectRequest.parse({ name: "x" }).tiers).toBeUndefined();
    const card = {
      projectId: "p1",
      days: 30,
      since: ts,
      finished: 0,
      builders: [],
      reviewers: [],
      pairs: [],
    };
    const parsed = FactoryScorecard.parse(card);
    expect(parsed.tiers).toBeUndefined();
    expect(parsed.steps).toBeUndefined();
  });

  it("reports no live model unless an adapter says so", () => {
    const caps = {
      resume: true,
      steer: false,
      interrupt: true,
      approvals: true,
      userQuestions: false,
      subagents: false,
      rollback: false,
      fork: false,
      images: false,
      planMode: false,
      reasoningEffort: false,
      mcp: false,
      skills: false,
    };
    expect(ProviderCapabilities.parse(caps).liveModel).toBeUndefined();
    expect(roundTrip(ProviderCapabilities, { ...caps, liveModel: true }).liveModel).toBe(true);
  });
});

describe("what a turn records", () => {
  const chosen = {
    step: "gate_fix" as const,
    tier: "small" as const,
    ranOn: "small" as const,
    outcome: "chosen" as const,
    model: "haiku",
    contextBefore: 41_000,
  };

  it("round-trips on the message that starts the turn, with the step, the tier and why", () => {
    const input = { text: "Fix the failing gates", attachments: [], tier: chosen };
    expect(roundTrip(UserInput, input).tier).toEqual(chosen);
    // An escalation ran one tier above the step's own.
    const up = { ...chosen, ranOn: "mid" as const, outcome: "escalated" as const, model: "sonnet" };
    expect(roundTrip(TurnTier, up)).toEqual(up);
    // A turn that kept the session's model says so, and carries no switch context.
    const kept = { step: "review" as const, tier: "strong" as const, ranOn: "strong" as const };
    const keptTurn = { ...kept, outcome: "kept" as const };
    expect(TurnTier.parse(keptTurn)).toEqual({ ...keptTurn, model: null });
    expect(TurnTier.parse({ ...kept, outcome: "unset" }).contextBefore).toBeUndefined();
  });

  it("refuses a step, a tier or an outcome it doesn't know", () => {
    for (const bad of [
      { step: "clarify" },
      { tier: "huge" },
      { ranOn: "huge" },
      { outcome: "maybe" },
      { contextBefore: -1 },
      { model: "" },
    ]) {
      expect(TurnTier.safeParse({ ...chosen, ...bad }).success).toBe(false);
    }
  });

  it("reads a switched turn back whole: the context before, the cache reads and the full-price input", () => {
    const turn = {
      sessionId: "s1",
      turnId: "u7",
      step: "gate_fix" as const,
      ranOn: "small" as const,
      outcome: "chosen" as const,
      model: "haiku",
      contextBefore: 41_000,
      cacheReadTokens: 0,
      fullPriceTokens: 41_900,
      inputCostUsd: 0.0419,
    };
    expect(roundTrip(SwitchedTurn, turn)).toEqual(turn);
    expect(roundTrip(SwitchedTurn, { ...turn, inputCostUsd: null }).inputCostUsd).toBeNull();
    expect(SwitchedTurn.safeParse({ ...turn, cacheReadTokens: -1 }).success).toBe(false);
    expect(SwitchedTurn.safeParse({ ...turn, contextBefore: undefined }).success).toBe(false);
  });
});

describe("the tiers on the wire", () => {
  it("a project's tiers are set tier by tier, switched off, or taken away", () => {
    const patch = { tiers: { small: { provider: "claude", model: "haiku" } } };
    // One tier named: the others stay absent, so saving it never resets them.
    expect(ProjectTiersPatch.parse(patch)).toEqual({
      tiers: { small: { provider: "claude", model: "haiku" } },
    });
    expect(ProjectTiersPatch.parse({ tiers: { mid: null } })).toEqual({ tiers: { mid: null } });
    expect(ProjectTiersPatch.parse({ enabled: false })).toEqual({ enabled: false });
    expect(roundTrip(UpdateProjectRequest, { tiers: patch }).tiers).toEqual(patch);
    // Null takes every tier away; absent leaves them alone.
    expect(UpdateProjectRequest.parse({ tiers: null }).tiers).toBeNull();
    expect(UpdateProjectRequest.parse({}).tiers).toBeUndefined();
    const stored = {
      ...project,
      tiers: { tiers: { small: { provider: "claude", model: "haiku" } }, enabled: true },
    };
    expect(Project.parse(stored).tiers?.tiers.mid).toBeNull();
    expect(Project.parse(stored).tiers?.tiers.small).toEqual({
      provider: "claude",
      model: "haiku",
    });
  });

  it("the factory's tiers are patched like its other knobs, and the scorecard carries a row per tier and step", () => {
    const tiers = { small: { provider: "claude", model: "haiku" } };
    const patched = FactoryTuningPatch.parse({ tiers });
    expect(patched.tiers).toEqual({ strong: null, mid: null, ...tiers });
    const row = {
      tier: "small" as const,
      step: null,
      turns: 12,
      escalated: 2,
      kept: 0,
      unset: 0,
      inputTokens: 1_200_000,
      cacheReadTokens: 900_000,
      costUsd: 1.4,
      estimatedUsd: 0.2,
      unpricedTurns: 0,
      finished: 5,
      merged: 4,
      firstPass: 3,
      reviseRounds: 6,
      costPerMergeUsd: 0.35,
    };
    expect(roundTrip(TierScorecardRow, row)).toEqual(row);
    expect(roundTrip(TierScorecardRow, { ...row, tier: null, step: "gate_fix" }).step).toBe(
      "gate_fix",
    );
    const card = {
      projectId: "p1",
      days: 30,
      since: ts,
      finished: 5,
      builders: [],
      reviewers: [],
      pairs: [],
      tiers: [row],
      steps: [{ ...row, tier: null, step: "gate_fix" }],
    };
    const parsed = roundTrip(FactoryScorecard, card);
    expect(parsed.tiers).toEqual([row]);
    expect(parsed.steps?.[0]?.step).toBe("gate_fix");
    expect(TierScorecardRow.safeParse({ ...row, tier: "huge" }).success).toBe(false);
  });
});

describe("applying a patch to a project's tiers", () => {
  const strong = { provider: "claude", model: "opus" };
  const mid = { provider: "claude", model: "sonnet" };

  it("starts from nothing set, and changes only what it names", () => {
    const first = applyProjectTiersPatch(undefined, { tiers: { strong } });
    expect(first).toEqual({ tiers: { strong, mid: null, small: null }, enabled: true });
    const second = applyProjectTiersPatch(first, { tiers: { mid } });
    expect(second.tiers).toEqual({ strong, mid, small: null });
    const unset = applyProjectTiersPatch(second, { tiers: { strong: null } });
    expect(unset.tiers.strong).toBeNull();
    expect(unset.tiers.mid).toEqual(mid);
  });

  it("turns the switch off and on without touching the tiers", () => {
    const set = applyProjectTiersPatch(undefined, { tiers: { strong } });
    const off = applyProjectTiersPatch(set, { enabled: false });
    expect(off).toEqual({ tiers: set.tiers, enabled: false });
    expect(tiersInUse(off.tiers, off.enabled)).toBe(false);
    expect(applyProjectTiersPatch(off, { enabled: true }).enabled).toBe(true);
    expect(applyProjectTiersPatch(off, {})).toEqual(off);
  });
});
