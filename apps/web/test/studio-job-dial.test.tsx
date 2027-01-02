import { StudioDoc, type StudioView } from "@codefactory/contracts";
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CompareProgress } from "@/components/studio/compare-status";
import { JobDial } from "@/components/studio/job-dial";
import { createMockClient } from "@/lib/api/mock";
import { phaseActivity } from "@/lib/studio-activity";
import { renderWithClient } from "./utils";

const at = "2027-01-02T00:00:00.000Z";
const view = (over: object = {}) =>
  ({
    doc: StudioDoc.parse({ projectId: "p1", createdAt: at, updatedAt: at, ...over }),
    legacy: { scans: [], inventory: [], modules: [] },
  }) as unknown as StudioView;

it("labels each job's widget and shows its own numbers", () => {
  renderWithClient(<JobDial projectId="p1" view={view()} job="readOld" />, createMockClient());
  const dial = screen.getByTestId("studio-dial-readOld");
  expect(dial.textContent).toContain("Reading the old app's code");
  expect(dial.textContent).toContain("Calls go where Settings sends them");
  renderWithClient(<JobDial projectId="p1" view={view()} job="compare" />, createMockClient());
  const compare = screen.getByTestId("studio-dial-compare");
  expect(compare.textContent).toContain("GitHub Copilot");
  expect(compare.textContent).toContain("Claude (model gateway)");
});

it("puts the running compare's dot on Gap analysis, not Discovery", () => {
  const running = view({
    parity: [
      {
        capabilityId: "c1",
        status: "checking",
        startedAt: at,
        finishedAt: null,
        steps: null,
        failed: [],
        items: [],
      },
    ],
  });
  const a = phaseActivity(running);
  expect(a.parity?.state).toBe("working");
  expect(a.understand).toBeNull();
});

it("tags each capability being compared with the provider it is on", () => {
  const running = view({
    domains: [{ id: "d", name: "Loans", capabilities: [{ id: "c1", name: "Run credit" }] }],
    parity: [
      {
        capabilityId: "c1",
        status: "checking",
        startedAt: at,
        finishedAt: null,
        steps: { done: 2, total: 9 },
        provider: "copilot",
        failed: [],
        items: [],
      },
    ],
  });
  renderWithClient(<CompareProgress projectId="p1" view={running} />, createMockClient());
  expect(screen.getByTestId("studio-parity-provider").textContent).toBe("Copilot");
});
