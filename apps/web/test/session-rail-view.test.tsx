import type { PrGatesResponse, Session } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionGateRail } from "@/components/gate-rail/session-rail";
import { SessionRailStrip } from "@/components/thread/session-rail-strip";
import { ApiRequestError } from "@/lib/api/http";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { renderWithClient } from "./utils";

/**
 * A session's gate rail on screen (§16.4): the same component as a factory item's, with the
 * session's own steps, read from its pull request's gates; the Gates mark opens what was checked.
 */

const CHECKS = {
  commands: [{ command: "pnpm test", name: "Tests", stage: "pr" as const }],
  untilPass: true,
  maxRounds: 3,
};
const PR = { number: 58, url: "https://github.com/hearth-co/storefront/pull/58", state: "open" };

const session = (over: Partial<Session> = {}): Session =>
  makeSession({
    id: "s-rail",
    projectId: "p-billing",
    role: "agent",
    status: "idle",
    provider: "claude",
    autonomy: "auto",
    purpose: "Fix the product page",
    workKey: "manual:s-rail",
    checks: CHECKS,
    pr: PR as Session["pr"],
    ...over,
  });

/** A mock client whose pull request gates answer as the test says (or 404 like an old server). */
function clientWith(gates: PrGatesResponse | "missing") {
  const client = createMockClient();
  return {
    ...client,
    github: {
      ...client.github,
      gates: async () => {
        if (gates === "missing") throw new ApiRequestError(404, "not_found", "No such route");
        return gates;
      },
    },
  } as typeof client;
}
const standing = (
  state: PrGatesResponse["standing"]["state"],
  detail: string | null = null,
): PrGatesResponse => ({ record: null, standing: { state, head: "4b1c9e2", detail } });

const steps = () =>
  [...screen.getByTestId("gate-rail").querySelectorAll("li")].map(
    (li) => `${li.getAttribute("data-step")}:${li.getAttribute("data-state")}`,
  );

describe("a session's rail", () => {
  it("shows Implement, Gates, Review and Merge, with the session as its agent", async () => {
    renderWithClient(<SessionGateRail session={session()} />, clientWith(standing("passed")), {
      withRouter: true,
    });
    await waitFor(() => expect(steps()[1]).toBe("gates:passed"));
    // The Assisted project reviews by default and hasn't yet: the work is at Review.
    expect(steps()).toEqual(["implement:passed", "gates:passed", "review:working", "merge:locked"]);
    const rail = screen.getByTestId("gate-rail");
    expect(
      within(rail)
        .getAllByTestId("gate-rail-worker")
        .map((w) => w.textContent),
    ).toEqual(["this session", "nobody", "reviewer", "you"]);
    // Every step's node carries its own state, the last one too, and the line is solid up to
    // the step the work has reached.
    expect(
      within(rail)
        .getAllByTestId("gate-rail-gate")
        .map((n) => n.dataset.state),
    ).toEqual(["passed", "passed", "working", "locked"]);
    expect(
      within(rail)
        .getAllByTestId("gate-rail-line")
        .map((l) => l.dataset.reached),
    ).toEqual(["true", "true", "false"]);
    expect(rail.querySelector('[aria-current="step"]')?.textContent).toContain("Review: Working");
  });

  it("in a side panel, draws one row of steps and shows what a step holds when asked", async () => {
    const wait = standing("waiting", "Its commits have to be pushed before the gates run");
    renderWithClient(<SessionGateRail session={session()} layout="steps" />, clientWith(wait), {
      withRouter: true,
    });
    await waitFor(() => expect(steps()[1]).toBe("gates:checking"));
    expect(screen.getByTestId("gate-rail").dataset.layout).toBe("steps");
    // The row carries only the names; the note waits in the step's card.
    expect(screen.queryByTestId("gate-rail-detail")).toBeNull();
    const gates = screen.getAllByTestId("gate-rail-step-name")[1] as HTMLElement;
    fireEvent.click(gates);
    const card = await screen.findByTestId("gate-rail-step-card");
    expect(within(card).getByTestId("gate-rail-detail").textContent).toBe(
      "Its commits have to be pushed before the gates run",
    );
  });

  it("says what the gates wait for, in their own words", async () => {
    const wait = standing("waiting", "Its commits have to be pushed before the gates run");
    renderWithClient(<SessionGateRail session={session()} />, clientWith(wait), {
      withRouter: true,
    });
    await waitFor(() => expect(steps()[1]).toBe("gates:checking"));
    expect(screen.getByTestId("gate-rail-detail").textContent).toBe(
      "Its commits have to be pushed before the gates run",
    );
  });

  it("opens what was checked from the Gates mark", async () => {
    const red = standing("failed", "`Tests` failed (exit 1).");
    renderWithClient(<SessionGateRail session={session()} />, clientWith(red), {
      withRouter: true,
    });
    await waitFor(() => expect(steps()[1]).toBe("gates:failed"));
    fireEvent.click(screen.getByTestId("gate-rail-gate-open"));
    const detail = await screen.findByTestId("session-gates-detail");
    expect(within(detail).getByTestId("session-gates-standing").textContent).toContain(
      "`Tests` failed (exit 1).",
    );
  });

  it("falls back to the session alone from a server that doesn't know the gates", async () => {
    const run = { ...CHECKS, lastRun: { failing: [], checkpoint: 1 } };
    renderWithClient(
      <SessionGateRail session={session({ checks: run })} />,
      clientWith("missing"),
      { withRouter: true },
    );
    await waitFor(() => expect(steps()[1]).toBe("gates:passed"));
  });

  it("shows gates that are off as Off, with the reason, and a session before its pull request", async () => {
    const off = session({ pr: null, checks: { ...CHECKS, untilPass: false } });
    renderWithClient(<SessionGateRail session={off} />, clientWith("missing"), {
      withRouter: true,
    });
    await waitFor(() => expect(steps()[1]).toBe("gates:off"));
    expect(screen.getByTestId("gate-rail-detail").textContent).toContain("Switched off");
  });

  it("is not drawn for a session that carries no work", async () => {
    const view = renderWithClient(
      <SessionGateRail session={session({ role: "pm" })} />,
      clientWith(standing("passed")),
      { withRouter: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(screen.queryByTestId("gate-rail")).toBeNull();
    view.unmount();
    renderWithClient(
      <SessionRailStrip session={session({ autonomy: "read_only" })} />,
      clientWith(standing("passed")),
      { withRouter: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(screen.queryByTestId("session-rail-strip")).toBeNull();
  });
});
