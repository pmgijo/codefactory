import type { OverviewResponse, OverviewStep, Project } from "@codefactory/contracts";

const STEPS = ["discovery", "gaps", "decisions", "backlog"] as const;

/** The mock's overview: the first project partway through its analysis, the others without one. */
export function mockOverview(projects: Project[]): OverviewResponse {
  const steps: OverviewStep[] = STEPS.map((key, i) => ({
    key,
    state: i < 2 ? "done" : i === 2 ? "now" : "todo",
  }));
  return {
    projects: projects.map((p, i) => ({
      projectId: p.id,
      analysis:
        i === 0
          ? {
              steps,
              working: false,
              built: 12,
              partial: 9,
              missing: 4,
              decisions: 6,
              ready: 2,
              areas: { done: 2, total: 5 },
            }
          : null,
      prs: { open: 2 - Math.min(i, 2), merged: 7 },
    })),
  };
}
