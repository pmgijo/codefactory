import { type FactoryItem, FactoryLimits } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PartStrip } from "@/components/factory/part-strip";
import { capText } from "@/components/factory/spec-approval";
import { createMockClient } from "@/lib/api/mock";
import { PLAN_DEMO_ITEM } from "@/lib/api/mock/factory-plan";
import { renderWithClient } from "./utils";

/** The part strip (§10.1 Parts): a planned feature's parts, its criteria, and Accept's decision. */

const PROJECT = "p-storefront";

async function demoItem() {
  const client = createMockClient();
  const { item } = await client.factory.item(PROJECT, PLAN_DEMO_ITEM);
  return { item, client };
}

describe("the part strip", () => {
  it("lists the parts in build order and which part owns each criterion", async () => {
    const { item, client } = await demoItem();
    renderWithClient(<PartStrip item={item} projectId={PROJECT} />, client);
    expect(screen.getByText(/Parts · 1 of 3 approved/)).toBeTruthy();
    const strip = screen.getByTestId("part-strip").textContent ?? "";
    expect(strip).toMatch(/P1Search index and query[\s\S]*1 revise round · at 4f2a9c1✓ approved/);
    expect(strip).toMatch(/P2Filters[\s\S]*● review/);
    expect(strip).toMatch(/P3Search page[\s\S]*○ next/);
    const criteria = screen.getByTestId("plan-criteria").textContent ?? "";
    // C1 is owned last by P3 (not built yet), C3 by P1 (reviewed).
    expect(criteria).toMatch(/C1Search returns[\s\S]*P3○ not built/);
    expect(criteria).toMatch(/C3An empty search[\s\S]*P1✓ reviewed/);
    expect(screen.queryByTestId("accept-decision")).toBeNull();
  });

  it("says nothing for work built in one go", async () => {
    const { item, client } = await demoItem();
    const { container } = renderWithClient(
      <PartStrip item={{ ...item, plan: null }} projectId={PROJECT} />,
      client,
    );
    expect(container.textContent).toBe("");
  });

  it("asks for a fix part on an unverifiable criterion, with what it must do", async () => {
    const { item, client } = await demoItem();
    const plan = item.plan as NonNullable<FactoryItem["plan"]>;
    const at = new Date().toISOString();
    const waiting: FactoryItem = {
      ...item,
      stage: "verifying",
      plan: {
        ...plan,
        phase: "accept",
        accept: {
          state: "waiting",
          askedAt: at,
          head: "abc",
          submittedAt: at,
          summary: "Checked",
          criteria: [
            { id: "C1", verdict: "met", evidence: "search.test.ts passes", confirmedAt: null },
            { id: "C2", verdict: "met", evidence: "filters.test.ts passes", confirmedAt: null },
            {
              id: "C3",
              verdict: "unverifiable",
              evidence: "No popularity data here",
              confirmedAt: null,
            },
          ],
        },
      },
    };
    const decide = vi.spyOn(client.factory, "decideAcceptance").mockResolvedValue(waiting);
    renderWithClient(<PartStrip item={waiting} projectId={PROJECT} />, client);
    expect(screen.getByTestId("accept-decision").textContent).toMatch(/couldn't verify C3/);
    expect(screen.getByTestId("plan-criteria").textContent).toMatch(
      /No popularity data here[\s\S]*◇ unverifiable/,
    );
    fireEvent.click(screen.getByRole("button", { name: /Ask for a fix/ }));
    fireEvent.change(screen.getByLabelText("What the fix part must do"), {
      target: { value: "Seed popularity in the test data" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send to the builder/ }));
    await waitFor(() => expect(decide).toHaveBeenCalled());
    expect(decide.mock.calls[0]?.slice(1)).toEqual([
      PLAN_DEMO_ITEM,
      { decision: "fix", note: "Seed popularity in the test data" },
    ]);
  });
});

describe("revising the plan", () => {
  it("calls out a blocked part and asks for a revision with what should change", async () => {
    const { item, client } = await demoItem();
    const plan = item.plan as NonNullable<FactoryItem["plan"]>;
    const at = new Date().toISOString();
    const blocked: FactoryItem = {
      ...item,
      plan: {
        ...plan,
        blocked: { part: "P2", reason: "Prices aren't indexed", at },
        revisions: [
          { at, by: "auto", reason: "No index yet", fromPart: "P2", replaced: ["Filters"] },
        ],
      },
    };
    const ask = vi.spyOn(client.factory, "requestPlanRevision").mockResolvedValue(blocked);
    renderWithClient(<PartStrip item={blocked} projectId={PROJECT} />, client);
    expect(screen.getByTestId("revise-plan").textContent).toMatch(
      /Plan needs revising: P2 can't be built as planned\.\s*Prices aren't indexed/,
    );
    expect(screen.getByTestId("part-strip").textContent).toContain(
      "Plan revised from P2 (replaced Filters): No index yet",
    );
    fireEvent.click(screen.getByRole("button", { name: /Revise the plan/ }));
    fireEvent.change(screen.getByLabelText("What should change in the plan"), {
      target: { value: "Index prices first" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ask for a revision/ }));
    await waitFor(() => expect(ask).toHaveBeenCalled());
    expect(ask.mock.calls[0]?.slice(1)).toEqual([PLAN_DEMO_ITEM, { note: "Index prices first" }]);
  });
});

describe("the plan's spend cap on the approval page", () => {
  it("is the per-item cap times the parts", () => {
    expect(capText(FactoryLimits.parse({ itemBudget: { usd: 5 } }), 3)).toBe(
      "$5.00 × 3 parts = $15.00",
    );
    expect(capText(FactoryLimits.parse({}), 3)).toBeNull();
  });
});
