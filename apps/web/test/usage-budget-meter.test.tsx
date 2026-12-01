import type { ProviderBudgetStatus } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsageLink } from "@/components/shell/top-bar/usage-link";
import { usageKeys } from "@/components/usage/api";
import { compactAmount, exactAmount, periodDates } from "@/components/usage/budget-format";
import { mockUsageApi } from "@/components/usage/mock-data";
import { renderWithClient } from "./utils";

/** The top bar's provider budget meters (§12.6): ok, warning, over, and none. */

function status(
  provider: string,
  providerName: string,
  over: Partial<ProviderBudgetStatus> & { used: number },
  budget: Partial<ProviderBudgetStatus["budget"]> = {},
): ProviderBudgetStatus {
  const b = {
    id: `pb-${provider}`,
    provider,
    unit: "usd" as const,
    limit: 360,
    period: "weekly" as const,
    warnAtPercent: 80,
    enabled: true,
    ...budget,
  };
  const percent = (over.used / b.limit) * 100;
  return {
    budget: b,
    providerName,
    periodStart: "2026-11-30",
    periodEnd: "2026-12-06",
    percent,
    state: percent >= 100 ? "exceeded" : percent >= b.warnAtPercent ? "warning" : "ok",
    estimated: false,
    unmultipliedModels: [],
    ...over,
  };
}

function withBudgets(providers: ProviderBudgetStatus[]) {
  vi.spyOn(mockUsageApi, "budgets").mockResolvedValue({ budgets: [], providers });
  return renderWithClient(<UsageLink />, undefined, { withRouter: true });
}

afterEach(() => vi.restoreAllMocks());

describe("budget figures", () => {
  it("formats compact and exact amounts per unit", () => {
    expect(compactAmount(212.4, "usd")).toBe("$212");
    expect(compactAmount(8.4, "usd")).toBe("$8.40");
    expect(compactAmount(48_200, "tokens")).toBe("48k");
    expect(compactAmount(150_000, "requests")).toBe("150k");
    expect(exactAmount(212.4, "usd")).toBe("$212.40");
    expect(exactAmount(48_210, "tokens")).toBe("48,210 tokens");
    expect(periodDates("2026-11-30", "2026-12-06")).toBe("Mon 30 Nov – Sun 6 Dec");
  });
});

describe("top bar budget meters", () => {
  it("shows a meter per provider in its state, the fullest first", async () => {
    withBudgets([
      status("claude", "Claude", { used: 212.4 }),
      status(
        "copilot",
        "GitHub Copilot",
        { used: 135_000 },
        { unit: "tokens", limit: 150_000, period: "monthly" },
      ),
      status("codex", "Codex", { used: 400 }),
    ]);
    const meters = await screen.findAllByTestId("top-bar-budget");
    expect(meters.map((m) => [m.textContent, m.dataset.state])).toEqual([
      ["Codex $400 / $360 wk", "exceeded"],
      ["GitHub Copilot 135k / 150k tokens mo", "warning"],
      ["Claude $212 / $360 wk", "ok"],
    ]);
    const bars = screen.getAllByTestId("budget-bar");
    expect(bars.map((b) => (b.firstChild as HTMLElement).className)).toEqual([
      expect.stringContaining("bg-status-failed"),
      expect.stringContaining("bg-status-waiting"),
      expect.stringContaining("bg-status-done"),
    ]);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/reports");
    expect(link.getAttribute("aria-label")).toContain("Claude: 59% of the weekly budget, on track");
  });

  it("shows the period, exact figures and that dollars are API-equivalent on focus", async () => {
    withBudgets([status("claude", "Claude", { used: 212.4, estimated: true })]);
    await screen.findByTestId("top-bar-budget");
    fireEvent.focus(screen.getByRole("link"));
    const details = await screen.findAllByTestId("budget-details");
    const text = details[0]?.textContent ?? "";
    expect(text).toContain("$212.40 of $360.00 API-equivalent (partly estimated)");
    expect(text).toContain("Mon 30 Nov – Sun 6 Dec");
    expect(text).toContain("not your bill");
  });

  it("names the unit for counts and explains credits with the models missing a multiplier", async () => {
    withBudgets([
      status(
        "copilot",
        "Copilot",
        { used: 48_000, unmultipliedModels: ["o9-preview"] },
        { unit: "credits", limit: 150_000, period: "monthly" },
      ),
    ]);
    const meter = await screen.findByTestId("top-bar-budget");
    expect(meter.textContent).toBe("Copilot 48k / 150k credits mo");
    fireEvent.focus(screen.getByRole("link"));
    const text = (await screen.findAllByTestId("budget-details"))[0]?.textContent ?? "";
    expect(text).toContain("48,000 credits of 150,000 credits");
    expect(text).toContain("One request per turn CodeFactory starts");
    expect(text).toContain("No multiplier yet, counted as 1: o9-preview");
    expect(text).not.toContain("API-equivalent");
  });

  it("keeps today's spend when there are no enabled budgets", async () => {
    const { queryClient } = withBudgets([
      status("claude", "Claude", { used: 10 }, { enabled: false }),
    ]);
    await waitFor(() => expect(queryClient.getQueryData(usageKeys.budgets)).toBeDefined());
    const link = await screen.findByRole("link", { name: "Usage" });
    expect(link.getAttribute("href")).toBe("/reports");
    expect(screen.queryByTestId("top-bar-budgets")).toBeNull();
  });
});
