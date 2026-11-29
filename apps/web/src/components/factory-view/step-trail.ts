import {
  type FactoryItemStage,
  firstWorkStep,
  flowSteps,
  type PipelineStep,
  type WorkType,
} from "@codefactory/contracts";

export type StepMark = "done" | "current" | "next";

export interface TrailStep {
  step: PipelineStep;
  mark: StepMark;
  /** What the current step waits on, when it isn't plain work on it. */
  note: string | null;
}

/**
 * Each step of the item's flow (`flowSteps`, §10.1) marked done, current or still to come, from
 * the step the status reports (the one the board draws it on):
 * - a queued item is classified and waits for a free agent on its first step;
 * - right after an automatic merge (`watching`) Merge stays current while CI on the default
 *   branch is watched; only a merged item has every step done;
 * - a stopped item (failed, rejected) has no current step.
 */
export function stepTrail(item: {
  type: WorkType | null;
  step: PipelineStep;
  stage: FactoryItemStage;
}): TrailStep[] {
  const steps = flowSteps(item.type).map((s) => s.id);
  let at: number;
  let note: string | null = null;
  if (item.stage === "merged" || item.step === "done") at = steps.length;
  else if (item.stage === "watching") {
    at = steps.indexOf("merge");
    note = "Merged; watching CI on the default branch";
  } else if (item.step === "queued") {
    at = steps.indexOf(firstWorkStep(item.type));
    note = "Waiting for a free agent";
  } else if (item.step === "stopped" || item.step === "ignored") at = -1;
  else at = steps.indexOf(item.step);
  return steps.map((step, i) => {
    const mark: StepMark = at === -1 ? "next" : i < at ? "done" : i === at ? "current" : "next";
    return { step, mark, note: mark === "current" ? note : null };
  });
}
