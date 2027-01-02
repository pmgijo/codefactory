import { describe, expect, it } from "vitest";
import { OverviewResponse } from "../src";

describe("overview", () => {
  it("round-trips a project with and without an analysis", () => {
    const steps = [
      { key: "discovery", state: "done" },
      { key: "gaps", state: "now" },
      { key: "decisions", state: "todo" },
      { key: "backlog", state: "todo" },
    ] as const;
    const analysis = { built: 15, partial: 30, missing: 0, decisions: 0, ready: 0, areas: null };
    const value = {
      projects: [
        {
          projectId: "p1",
          analysis: { steps: [...steps], working: true, ...analysis },
          prs: { open: 2, merged: 14 },
        },
        { projectId: "p2", analysis: null, prs: { open: 0, merged: 0 } },
      ],
    };
    expect(OverviewResponse.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
  });
});
