import type { GateResult, PrGatesResponse, Session } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionRailBar } from "@/components/gate-rail/compact-bar";
import { SessionGateRail } from "@/components/gate-rail/session-rail";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { gateResult } from "@/lib/api/mock/fixtures/rail-demo";
import { renderWithClient } from "./utils";

/**
 * The compact rail under a session's header and the stepper in its GitHub panel (gated flows
 * §16.5): the headline with its action, a segment per step, and the finished steps folded.
 */

const HEAD = "abc1234";

const session = (): Session =>
  makeSession({
    id: "s-bar",
    projectId: "p-billing",
    role: "agent",
    status: "idle",
    provider: "claude",
    autonomy: "auto",
    purpose: "Coupons",
    workKey: "manual:s-bar",
    checks: {
      commands: [
        { command: "pnpm lint", name: "Lint" },
        { command: "pnpm test", name: "Tests" },
      ],
      untilPass: true,
      maxRounds: 3,
    },
    pr: { number: 77, url: "https://github.com/hearth-co/billing-api/pull/77", state: "open" },
  });

function gates(results: GateResult[], state: "passed" | "failed"): PrGatesResponse {
  return {
    record: {
      id: "p-billing:77",
      projectId: "p-billing",
      number: 77,
      gates: results,
      diffRules: {
        head: HEAD,
        findings: [],
        unchecked: [],
        partial: false,
        at: results[0]?.at ?? "",
      },
      allowances: [],
      mergeAllowances: [],
      revised: null,
      revises: 0,
      review: null,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    standing: { state, head: HEAD, detail: state === "failed" ? "`Tests` failed (exit 1)." : null },
  };
}

function clientWith(answer: PrGatesResponse) {
  const client = createMockClient();
  return { ...client, github: { ...client.github, gates: async () => answer } } as typeof client;
}

describe("the compact rail", () => {
  it("draws a segment per step in its state, and says the gates fail with Show failures", async () => {
    const red = gates(
      [
        gateResult(HEAD, "Lint", "pnpm lint", "passed", 5_000),
        gateResult(HEAD, "Tests", "pnpm test", "failed", 50_000, "3 failed"),
      ],
      "failed",
    );
    renderWithClient(<SessionRailBar session={session()} />, clientWith(red), { withRouter: true });
    await waitFor(() =>
      expect(screen.getByTestId("rail-headline").textContent).toBe("Gates failing: Tests"),
    );
    const segments = screen.getAllByTestId("rail-segment");
    expect(segments.map((s) => `${s.dataset.step}:${s.dataset.state}`)).toEqual([
      "implement:passed",
      "gates:failed",
      "review:locked",
      "merge:locked",
    ]);
    expect(segments[1]?.getAttribute("aria-label")).toBe("Gates: Failed. `Tests` failed (exit 1).");
    expect(segments[1]?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("rail-action").dataset.action).toBe("show_failures");
  });
});

describe("the panel's stepper", () => {
  it("folds the finished steps before the current one, and opens them all with Show all", async () => {
    const green = gates(
      [
        gateResult(HEAD, "Lint", "pnpm lint", "passed", 5_000),
        gateResult(HEAD, "Tests", "pnpm test", "passed", 50_000),
      ],
      "passed",
    );
    renderWithClient(<SessionGateRail session={session()} layout="column" />, clientWith(green), {
      withRouter: true,
    });
    // Billing API reviews every pull request: the work waits at Review.
    await waitFor(() =>
      expect(screen.getAllByTestId("gate-rail-folded")[1]?.textContent).toContain("2/2 · took 55s"),
    );
    const folded = screen.getAllByTestId("gate-rail-folded");
    expect(folded).toHaveLength(2);
    expect(screen.getByRole("listitem", { current: "step" }).dataset.step).toBe("review");

    fireEvent.click(folded[1] as HTMLElement);
    expect(screen.getAllByTestId("gate-rail-folded")).toHaveLength(1);
    expect(screen.getAllByTestId("gate-chip").map((c) => c.dataset.status)).toEqual([
      "passed",
      "passed",
    ]);

    fireEvent.click(screen.getByTestId("gate-rail-show-all"));
    expect(screen.queryAllByTestId("gate-rail-folded")).toHaveLength(0);
    fireEvent.click(screen.getByTestId("gate-rail-show-all"));
    expect(screen.getAllByTestId("gate-rail-folded")).toHaveLength(2);
  });
});
