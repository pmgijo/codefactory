import {
  type GateTrailStep,
  gateTrail,
  githubPrId,
  type PipelineStep,
  type PrGatesResponse,
  type Session,
} from "@codefactory/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useClient } from "@/lib/api";
import { useProject } from "@/lib/queries";
import { onLiveEvent } from "@/lib/realtime";
import { carriesWork, sessionTrailInput } from "@/lib/session-rail";
import { useReviewHold } from "@/lib/session-review";
import { GateRail } from "./gate-rail";
import { SessionGatesDetail } from "./session-gates-detail";
import { useRailWorkers } from "./workers";

/**
 * The gate rail of a session's own work (§16.4), the same picture as a factory item's: Implement,
 * Gates, Review and Merge, with the gates marked Off when the session's Checks are off. Read from
 * the session, its pull request's gates and the review that holds it; the Gates mark opens what
 * was checked. Nothing for a session that carries no work (the Assistant, Chief, a Read-only
 * session).
 */

const LABEL: Partial<Record<PipelineStep, string>> = {
  implement: "Implement",
  gates: "Gates",
  review: "Review",
  merge: "Merge",
};

const gatesKey = (prId: string) => ["github", "gates", prId] as const;

/** The pull request's gates, kept fresh by `pr_gates.updated`; null where there is no record. */
function usePrGates(session: Session): PrGatesResponse | null {
  const client = useClient();
  const queryClient = useQueryClient();
  const prId =
    session.projectId && session.pr ? githubPrId(session.projectId, session.pr.number) : null;
  useEffect(() => {
    if (!prId) return;
    return onLiveEvent((env) => {
      if (env.type === "pr_gates.updated") {
        void queryClient.invalidateQueries({ queryKey: gatesKey(prId) });
      }
    });
  }, [prId, queryClient]);
  const { data } = useQuery({
    queryKey: gatesKey(prId ?? ""),
    queryFn: () => client.github.gates(prId ?? ""),
    enabled: prId !== null,
    // A server from before the gates answers 404: the rail then reads the session alone.
    retry: false,
    refetchInterval: 30_000,
  });
  return data ?? null;
}

export function SessionGateRail({
  session,
  layout,
  className,
}: {
  session: Session;
  layout?: "row" | "column";
  className?: string;
}) {
  const project = useProject(session.projectId);
  const gates = usePrGates(session);
  const hold = useReviewHold(session);
  const trail = useMemo(
    () =>
      gateTrail(
        sessionTrailInput({
          session,
          project,
          gates,
          reviewing: hold !== null,
          reviewSessionId: hold?.sessionId ?? null,
        }),
      ),
    [session, project, gates, hold],
  );
  const workers = useRailWorkers(trail);
  if (!carriesWork(session)) return null;
  return (
    <GateRail
      trail={trail}
      label={(step) => LABEL[step] ?? step}
      workers={workers}
      layout={layout}
      className={className}
      gateDetail={(step: GateTrailStep) =>
        step.step === "gates" ? <SessionGatesDetail session={session} gates={gates} /> : null
      }
    />
  );
}
