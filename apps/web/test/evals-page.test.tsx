import { EvalsView } from "@codefactory/contracts";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EvalsBody } from "@/components/evals/evals-body";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

/** The Evals page shows a run's steps, its gaps against the run before, and the history. */

const sample = (id: string, verdict: "right" | "wrong" | "unsure") => ({
  id,
  check: "tags",
  subject: `Feature ${id}`,
  claim: "Tagged Home Loan › Top-up",
  verdict,
  why: "The code says so",
});
const run = (id: string, at: string, verdicts: ("right" | "wrong" | "unsure")[]) => ({
  id,
  startedAt: at,
  finishedAt: at,
  status: "done",
  version: "0.7.10",
  checks: [
    {
      check: "tags",
      label: "Tags",
      sampled: verdicts.length,
      right: verdicts.filter((v) => v === "right").length,
      wrong: verdicts.filter((v) => v === "wrong").length,
      unsure: verdicts.filter((v) => v === "unsure").length,
    },
  ],
  samples: verdicts.map((v, i) => sample(`tags:f${i}`, v)),
});

describe("the Evals page", () => {
  it("shows the share right, the gaps fixed and new, and opens an older run", async () => {
    const client = createMockClient();
    client.studio.evals = async () =>
      EvalsView.parse({
        projectId: "p-storefront",
        runs: [
          run("r2", "2026-12-31T09:00:00.000Z", [
            "right",
            "right",
            "right",
            "right",
            "wrong",
            "unsure",
          ]),
          run("r1", "2026-12-31T08:00:00.000Z", [
            "wrong",
            "right",
            "right",
            "right",
            "right",
            "unsure",
          ]),
        ],
      });
    renderWithClient(<EvalsBody projectId="p-storefront" />, client);
    const steps = await screen.findByTestId("evals-steps");
    expect(steps.textContent).toContain("80%");
    const gaps = screen.getByTestId("evals-gaps");
    expect(gaps.textContent).toContain("Fixed");
    expect(gaps.textContent).toContain("New");
    // An older run opens against nothing before it.
    const history = screen.getByTestId("evals-history");
    fireEvent.click(history.querySelectorAll("button")[1] as HTMLElement);
    expect(await screen.findByText(/the first run/)).toBeTruthy();
  });

  it("lays out the compare audit by capability, with why and the gaps it confirmed", async () => {
    const client = createMockClient();
    const audit = (id: string, verdict: "right" | "wrong", over: object = {}) => ({
      id: `audit:${id}`,
      check: "audit",
      subject: `Save edits: ${id}`,
      group: "Save edits",
      claim: "Missing: the new app doesn't do it",
      verdict,
      ...over,
    });
    client.studio.evals = async () =>
      EvalsView.parse({
        projectId: "p-storefront",
        runs: [
          {
            ...run("r1", "2026-12-31T08:00:00.000Z", ["right"]),
            checks: [
              { check: "audit", label: "Compare audit", sampled: 3, right: 1, wrong: 2, unsure: 0 },
            ],
            samples: [
              audit("a", "right", { oldAt: "src/Save.java:10" }),
              audit("b", "wrong", { partly: true, cause: "narrow-search" }),
              audit("c", "wrong", { cause: "narrow-search" }),
            ],
          },
        ],
      });
    renderWithClient(<EvalsBody projectId="p-storefront" />, client);
    const panel = await screen.findByTestId("evals-audit");
    expect(panel.textContent).toContain("Save edits");
    expect(panel.textContent).toContain("Looked in too few places");
    expect(panel.textContent).toContain("src/Save.java:10");
  });

  it("opens on the ground truth with no audit yet, and reviews feature-to-capability calls", async () => {
    const client = createMockClient();
    const view = EvalsView.parse({
      projectId: "p-storefront",
      mapping: {
        importedAt: "2027-01-01T00:00:00.000Z",
        items: [
          { id: "LF-1", feature: "Loan limits", draft: "cap-a", confidence: "high" },
          { id: "LF-2", feature: "Test fixtures", draft: "none", confidence: "low" },
          { id: "LF-3", feature: "Fees", draft: "cap-a", review: "wrong", truth: "cap-b" },
        ],
      },
      mappingScore: { total: 1, right: 0, leftOut: 0, invented: 0, misplaced: 1 },
      mappingOptions: [
        { capabilityId: "cap-a", name: "Limits", area: "Lending" },
        { capabilityId: "cap-b", name: "Fees", area: "Lending" },
      ],
    });
    client.studio.evals = async () => view;
    const confirmed: string[][] = [];
    client.studio.confirmMapping = async (_p, req) => {
      confirmed.push(req.itemIds);
      return view;
    };
    renderWithClient(<EvalsBody projectId="p-storefront" />, client);
    const tabs = await screen.findByTestId("evals-tabs");
    expect(tabs.querySelector('[aria-selected="true"]')?.textContent).toBe("Ground truth");
    fireEvent.click(screen.getByTestId("evals-truth-mapping"));
    const panel = await screen.findByTestId("evals-mapping");
    expect(panel.textContent).toContain("Matching got 0 of 1 right");
    expect(panel.textContent).toContain("Lending › Limits");
    expect(panel.textContent).toContain("No capability");
    fireEvent.click(screen.getByTestId("mapping-filter-high"));
    const confirm = screen.getByTestId("mapping-confirm-shown");
    expect(confirm.textContent).toContain("Confirm the 1 shown");
    fireEvent.click(confirm);
    await vi.waitFor(() => expect(confirmed).toEqual([["LF-1"]]));
  });
});
