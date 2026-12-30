import { EvalsView } from "@codefactory/contracts";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
});
