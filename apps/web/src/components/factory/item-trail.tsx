import {
  clarifyStanding,
  type FactoryItem,
  type FactoryItemRail,
  type FactoryWorkItem,
  type GateTrailInput,
  gateFails,
  gateTrail,
  pipelineStep,
  planStanding,
} from "@codefactory/contracts";
import { useMemo } from "react";
import { GateRail } from "@/components/gate-rail/gate-rail";
import { HeadlineText } from "@/components/gate-rail/rail-headline";
import { useRailWorkers } from "@/components/gate-rail/workers";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { railHeadline } from "@/lib/rail-headline";
import { GatesDetailView } from "./gates-detail";
import { diffRulesOnly, gatesStanding } from "./gates-standing";
import { stepLabel } from "./meta";

/**
 * A factory item as the gate trail reads it (§10.1): the one place that knows a factory item's
 * fields. `work` carries what the item alone doesn't: the step the status reports and the session
 * working on it now (the item response's `rail`, or its row in the status). `prWaitsForYou`:
 * its pull request waits for a person to merge it.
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
    // Where its pull request gates stand, once it has a pull request (`gates-standing.ts`).
    gates: item.pr ? gatesStanding(item) : null,
    gatesDiffRulesOnly: Boolean(item.pr) && diffRulesOnly(item),
    watching: item.stage === "watching",
    approvalPending: item.specApproval?.state === "pending",
    // Its interview's standing, or Skipped for a mechanical feature (§10.1 Clarify).
    clarify: clarifyStanding(item),
    // Its Plan and Accept, or Skipped for a feature built in one go (§10.1 Plan).
    plan: planStanding(item),
    mergeWaitsOnPerson: item.stage === "escalated" || prWaitsForYou,
    reverted: item.stage === "reverted",
    // What stopped it, on the step it stopped at (its builder's provider rejecting the key…).
    stoppedReason: item.stage === "failed" ? item.reason : null,
    // A bug that wasn't reproduced, or a feature that isn't to be built, stopped at its first step.
    prepared: ["reproduced", "implement", "plan"].includes(item.investigation?.outcome ?? ""),
    pr: item.pr,
    builderSessionId: item.builderSessionId,
    reviewerSessionId: item.reviewerSessionId,
    activeSessionId:
      work?.activeSessionId ??
      ((step === "review" || step === "accept") && item.reviewerSessionId
        ? item.reviewerSessionId
        : item.builderSessionId),
  };
}

/**
 * A factory item's gate rail: in the Factory view's side sheet and at the top of its page. It
 * reads the item's own request (`FactoryItemResponse.rail`): the step the status reports, the
 * session at work and whether the merge waits for a person. From a server that sends no `rail`
 * the trail comes from the item alone. The Gates node opens what was checked. On the item's page
 * (`headline`) a line above it says where the item stands (gated flows §16.5); its only action is
 * Show failures, since the factory's own controls act on the item.
 */
export function ItemGateRail({
  item,
  rail,
  projectId,
  layout,
  className,
  headline = false,
}: {
  item: FactoryItem;
  /** What the item's request says beyond the item; null when it sent none. */
  rail: FactoryItemRail | null;
  projectId: string;
  layout?: "row" | "column";
  className?: string;
  /** Say where the item stands above the rail, for its page. */
  headline?: boolean;
}) {
  const trail = useMemo(
    () => gateTrail(itemTrailInput(item, rail, rail?.mergeWaitsOnPerson ?? false)),
    [item, rail],
  );
  const workers = useRailWorkers(trail);
  const said = useMemo(
    () =>
      railHeadline({
        trail,
        label: (step) => stepLabel(step, item.type),
        openQuestions: 0,
        failingGates: (item.gates ?? []).filter(gateFails).map((r) => r.name ?? r.command),
        reviewer: null,
        pr: item.pr ? { state: item.pr.state, mergeable: null, checks: null } : null,
        checksOff: false,
        canTurnOnChecks: false,
      }),
    [trail, item],
  );
  const stepper = (
    <GateRail
      trail={trail}
      label={(step) => stepLabel(step, item.type)}
      workers={workers}
      layout={layout}
      className={headline ? undefined : className}
      gateDetail={(step) =>
        step.step === "gates" && item.pr ? (
          <GatesDetailView item={item} projectId={projectId} />
        ) : null
      }
    />
  );
  if (!headline) return stepper;
  return (
    <div className={className}>
      <div className="flex min-w-0 items-center gap-3 px-1.5 pt-0.5 pb-2.5">
        <HeadlineText headline={said} className="flex-1" />
        {said.action?.kind === "show_failures" && item.pr && (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="xs" variant="outline" data-testid="rail-action">
                {said.action.label}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-[70vh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto scroll-thin p-3"
            >
              <GatesDetailView item={item} projectId={projectId} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      {stepper}
    </div>
  );
}
