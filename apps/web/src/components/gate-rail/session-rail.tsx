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
import { useSessionClarify } from "@/lib/session-clarify";
import { carriesWork, sessionTrailInput } from "@/lib/session-rail";
import { useReviewHold } from "@/lib/session-review";
import { GateRail } from "./gate-rail";
import { SessionClarifyDetail } from "./session-clarify-detail";
import { SessionGatesDetail } from "./session-gates-detail";
import { useRailWorkers } from "./workers";

/**
 * The gate rail of a session's own work (§16.4), the same picture as a factory item's: Clarify
 * (for a session from an issue), Implement, Gates, Review and Merge, with the gates marked Off when
 * the session's Checks are off. Read from the session, its pull request's gates, the review that
 * holds it and its Clarify record; the Gates and Clarify marks open what was checked. Nothing for a session that carries no work (the Assistant, Chief, a Read-only
 * session).
 */

const LABEL: Partial<Record<PipelineStep, string>> = {
  clarify: "Clarify",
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
  const clarify = useSessionClarify(session, project);
  const trail = useMemo(
    () =>
      gateTrail(
        sessionTrailInput({
          session,
          project,
          gates,
          reviewing: hold !== null,
          reviewSessionId: hold?.sessionId ?? null,
          clarify,
        }),
      ),
    [session, project, gates, hold, clarify],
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
      gateDetail={(step: GateTrailStep) => {
        if (step.step === "gates") return <SessionGatesDetail session={session} gates={gates} />;
        if (step.step === "clarify" && clarify) {
          return <SessionClarifyDetail session={session} clarify={clarify} />;
        }
        return null;
      }}
    />
  );
}
