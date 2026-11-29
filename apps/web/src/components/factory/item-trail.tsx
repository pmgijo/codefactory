import {
  type FactoryItem,
  type FactoryWorkItem,
  type GateTrailInput,
  gateTrail,
  pipelineStep,
} from "@codefactory/contracts";
import { useMemo } from "react";
import { GateRail } from "@/components/gate-rail/gate-rail";
import { useRailWorkers } from "@/components/gate-rail/workers";
import { useFactoryStatus } from "@/lib/factory";
import { stepLabel } from "./meta";

/**
 * A factory item as the gate trail reads it (§10.1): the one place that knows a factory item's
 * fields. `work` is its row in the status, which carries what the item alone doesn't: the session
 * working on it now and whether its pull request waits for a person to merge it.
 */
export function itemTrailInput(
  item: FactoryItem,
  work: Pick<FactoryWorkItem, "step" | "activeSessionId"> | null,
  prWaitsForYou: boolean,
): GateTrailInput {
  const step = work?.step ?? pipelineStep(item);
  return {
    type: item.type,
    step,
    watching: item.stage === "watching",
    approvalPending: item.specApproval?.state === "pending",
    mergeWaitsOnPerson: item.stage === "escalated" || prWaitsForYou,
    reverted: item.stage === "reverted",
    // A bug that wasn't reproduced, or a feature that isn't to be built, stopped at its first step.
    prepared:
      item.investigation?.outcome === "reproduced" || item.investigation?.outcome === "implement",
    pr: item.pr,
    builderSessionId: item.builderSessionId,
    reviewerSessionId: item.reviewerSessionId,
    activeSessionId:
      work?.activeSessionId ??
      (step === "review" && item.reviewerSessionId
        ? item.reviewerSessionId
        : item.builderSessionId),
  };
}

/** A factory item's gate rail: in the Factory view's side sheet and at the top of its page. */
export function ItemGateRail({
  item,
  projectId,
  layout,
  className,
}: {
  item: FactoryItem;
  projectId: string;
  layout?: "row" | "column";
  className?: string;
}) {
  // The Factory view already holds the status; the item page reads it for the rail (the same
  // cached query). Until it arrives the trail comes from the item alone.
  const { data: f } = useFactoryStatus(projectId);
  const trail = useMemo(() => {
    const lists = f ? [f.backlog, f.inProgress, f.viewRecent, f.recent, f.ignored] : [];
    const work = lists.flat().find((w) => w.id === item.id) ?? null;
    const waits =
      f?.pullRequests.some((p) => p.itemId === item.id && p.state === "waiting_for_you") ?? false;
    return gateTrail(itemTrailInput(item, work, waits));
  }, [item, f]);
  const workers = useRailWorkers(trail);
  return (
    <GateRail
      trail={trail}
      label={(step) => stepLabel(step, item.type)}
      workers={workers}
      layout={layout}
      className={className}
    />
  );
}
