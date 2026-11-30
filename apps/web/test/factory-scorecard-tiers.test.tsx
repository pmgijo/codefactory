import type {
  FactoryScorecard,
  ScorecardDays,
  SwitchedTurn,
  TierScorecardRow,
} from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ScorecardCard } from "@/components/factory/scorecard-card";
import {
  escalations,
  fullPriceShare,
  NO_TIERS,
  switchedCost,
  switchedInput,
  tierLabel,
  turnsCost,
  turnsTitle,
} from "@/components/factory/scorecard-tiers";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

/** The scorecard by tier and by step on the factory panel (§15.4, 2d-iv). */

const tierRow = (patch: Partial<TierScorecardRow> = {}): TierScorecardRow => ({
  tier: "small",
  step: null,
  turns: 6,
  escalated: 1,
  kept: 0,
  unset: 0,
  inputTokens: 10_000,
  cacheReadTokens: 50_000,
  costUsd: 0.42,
  estimatedUsd: 0.42,
  unpricedTurns: 0,
  finished: 3,
  merged: 2,
  firstPass: 1,
  reviseRounds: 2,
  costPerMergeUsd: 1.5,
  failed: 1,
  reverted: 0,
  medianMergeMs: 2 * 60 * 60 * 1000,
  ...patch,
});

const switched: SwitchedTurn = {
  sessionId: "s1",
  turnId: "u2",
  step: "gate_fix",
  ranOn: "small",
  outcome: "chosen",
  model: "claude-haiku-5-5",
  contextBefore: 41_500,
  cacheReadTokens: 500,
  fullPriceTokens: 42_000,
  inputCostUsd: 0.004255,
};

describe("the tier and step figures", () => {
  it("names tiers, prices turns and counts escalations against the turns on a tier", () => {
    expect([tierLabel("strong"), tierLabel(null)]).toEqual(["Strong", "Role's model"]);
    expect(turnsCost(tierRow())).toBe("≈ $0.42");
    expect(turnsCost(tierRow({ costUsd: 0, estimatedUsd: 0, unpricedTurns: 2 }))).toBe(
      "Not priced",
    );
    expect(escalations(tierRow())).toBe("1 of 6 · 17%");
    expect(escalations(tierRow({ escalated: 0, unset: 6 }))).toBe("—");
    // A review runs on the top tier: nothing to escalate to.
    expect(escalations(tierRow({ step: "review", escalated: 0 }))).toBe("—");
    expect(escalations(tierRow({ step: "gate_fix", escalated: 0 }))).toBe("0 of 6 · 0%");
    expect(turnsTitle(tierRow({ turns: 7, kept: 1 }))).toBe(
      "6 on a tier · 1 escalated · 1 kept the session's model",
    );
    expect(switchedCost(switched)).toBe("≈ $0.004");
    expect(switchedCost({ ...switched, inputCostUsd: null })).toBe("Not priced");
    expect(switchedInput(switched)).toMatch(/before · .* cached · .* full price$/);
    expect(fullPriceShare([switched])).toBe("99%");
  });
});

describe("the Scorecard card by tier and step", () => {
  const card = (days: ScorecardDays, patch: Partial<FactoryScorecard>): FactoryScorecard => ({
    projectId: "p-app",
    days,
    since: "2026-10-15T12:00:00.000Z",
    finished: 3,
    builders: [],
    reviewers: [],
    pairs: [],
    ...patch,
  });
  const open = () => {
    const details = screen.getByTestId("factory-scorecard") as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
  };

  it("says plainly that no tier is set when every turn ran on the role's model", async () => {
    const client = createMockClient();
    client.factory.scorecard = vi.fn(async (_id: string, days: ScorecardDays) =>
      card(days, { tiers: [tierRow({ tier: null, unset: 6, escalated: 0 })], steps: [] }),
    );
    renderWithClient(<ScorecardCard projectId="p-app" />, client);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Tier" }));
    expect(await screen.findByText(NO_TIERS)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(screen.getByText(NO_TIERS)).toBeTruthy();
    expect(screen.queryByTestId("factory-scorecard-switched")).toBeNull();
  });

  it("shows the rows by tier, then by step with the switched turns", async () => {
    const client = createMockClient();
    const scorecard = vi.fn(async (_id: string, days: ScorecardDays) =>
      card(days, {
        tiers: [tierRow({ tier: "mid", escalated: 1 }), tierRow({ tier: null, unset: 4 })],
        steps: [tierRow({ tier: null, step: "gate_fix", turns: 6, escalated: 1, finished: 0 })],
        switched: [switched],
      }),
    );
    client.factory.scorecard = scorecard;
    renderWithClient(<ScorecardCard projectId="p-app" />, client);
    expect(scorecard).not.toHaveBeenCalled();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Tier" }));
    await waitFor(() =>
      expect(screen.getAllByTestId("factory-scorecard-tier-row")).toHaveLength(2),
    );
    const [mid, none] = screen.getAllByTestId("factory-scorecard-tier-row");
    expect(mid?.textContent).toContain("Mid");
    expect(mid?.textContent).toContain("≈ $1.50");
    expect(mid?.textContent).toContain("2h");
    expect(none?.textContent).toContain("Role's model");

    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    const step = screen.getByTestId("factory-scorecard-step-row");
    expect(step.textContent).toContain("Fix failing gates");
    expect(step.textContent).toContain("1 of 6 · 17%");
    expect(screen.getByTestId("factory-scorecard-switched").textContent).toContain(
      "1 switched turn",
    );
    expect(screen.getByTestId("factory-scorecard-switched-turn").textContent).toContain(
      "claude-haiku-5-5",
    );
  });

  it("shows the mock client's demo tiers for a factory project", async () => {
    const client = createMockClient();
    renderWithClient(<ScorecardCard projectId="p-storefront" />, client);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Tier" }));
    await waitFor(() =>
      expect(screen.getAllByTestId("factory-scorecard-tier-row").length).toBeGreaterThan(1),
    );
    const demo = await client.factory.scorecard("p-storefront", 30);
    const total = (rows: TierScorecardRow[] | undefined) =>
      (rows ?? []).reduce((n, r) => n + r.finished, 0);
    // Each finished item counts under one tier: the tiers add up to the same work.
    expect(total(demo.tiers)).toBe(demo.finished);
  });
});
