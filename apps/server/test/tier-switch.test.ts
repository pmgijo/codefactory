import { describe, expect, it } from "vitest";
import { planSwitch, switchRecord } from "../src/services/factory/tier-switch";

const mid = { provider: "claude", model: "sonnet" };
const base = {
  from: "strong" as const,
  to: "mid" as const,
  target: mid,
  session: { provider: "claude", model: "opus" },
  live: true,
  escalating: false,
};

describe("changing a running session's model for a step", () => {
  it("switches where the provider can, on the same provider, and says chosen", () => {
    expect(planSwitch(base)).toEqual({
      outcome: "chosen",
      change: true,
      model: "sonnet",
      ranOn: "mid",
    });
  });

  it("keeps the session's model, and says so, when the provider can't switch live", () => {
    expect(planSwitch({ ...base, live: false })).toEqual({
      outcome: "kept",
      change: false,
      model: "opus",
      ranOn: "strong",
    });
  });

  it("keeps it when the tier is on another provider: a conversation doesn't cross providers", () => {
    const plan = planSwitch({ ...base, target: { provider: "codex", model: "mini" } });
    expect(plan).toMatchObject({ outcome: "kept", change: false, model: "opus" });
  });

  it("changes nothing when the session already runs the tier's model", () => {
    const plan = planSwitch({ ...base, session: { provider: "claude", model: "sonnet" } });
    expect(plan).toEqual({ outcome: "chosen", change: false, model: "sonnet", ranOn: "mid" });
  });

  it("an escalation is escalated when it switches, and kept when it can't", () => {
    const up = { ...base, from: "mid" as const, to: "strong" as const, escalating: true };
    const strong = { provider: "claude", model: "opus" };
    const done = planSwitch({
      ...up,
      target: strong,
      session: { provider: "claude", model: "sonnet" },
    });
    expect(done).toEqual({ outcome: "escalated", change: true, model: "opus", ranOn: "strong" });
    const stuck = planSwitch({
      ...up,
      target: strong,
      session: { provider: "claude", model: "sonnet" },
      live: false,
    });
    expect(stuck).toMatchObject({ outcome: "kept", change: false, model: "sonnet", ranOn: "mid" });
    // Already on the higher tier's model: nothing to escalate to.
    const same = planSwitch({ ...up, target: strong, session: strong });
    expect(same.outcome).toBe("kept");
  });
});

describe("what a switch records", () => {
  it("carries the context size from before the switch, only when the model changed", () => {
    const plan = planSwitch(base);
    expect(switchRecord("implement_feature", plan, "strong", 48_000)).toEqual({
      step: "implement_feature",
      tier: "strong",
      ranOn: "mid",
      outcome: "chosen",
      model: "sonnet",
      contextBefore: 48_000,
    });
    const kept = planSwitch({ ...base, live: false });
    expect(switchRecord("implement_feature", kept, "strong", 48_000)).not.toHaveProperty(
      "contextBefore",
    );
    // The provider reported no size: none is invented.
    expect(switchRecord("gate_fix", plan, "mid", undefined)).not.toHaveProperty("contextBefore");
  });
});
