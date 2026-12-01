import {
  type GateTrailStep,
  type GithubPrDetails,
  gateTrail,
  githubPrId,
  type InboxItem,
  type PipelineStep,
  type PrGatesResponse,
  type Session,
  type SessionClarify,
  type SessionReviewHold,
} from "@codefactory/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useClient } from "@/lib/api";
import { useProject, useSessionLookup, useSnapshotData } from "@/lib/queries";
import { type RailHeadline, railHeadline } from "@/lib/rail-headline";
import { gateChips } from "@/lib/rail-steps";
import { onLiveEvent } from "@/lib/realtime";
import { useSessionClarify } from "@/lib/session-clarify";
import { sessionTrailInput } from "@/lib/session-rail";
import { useReviewHold } from "@/lib/session-review";
import { type RailWorker, useRailWorkers } from "./workers";

/**
 * Everything a session's rail reads (§16.4, gated flows §16.5): the trail, its workers, the pull
 * request's gates and details, the review (running or recorded), the Clarify record, the open
 * questions to you and the headline. Read once here so the compact bar under the header and the
 * stepper in the GitHub panel say the same thing.
 */

const LABEL: Partial<Record<PipelineStep, string>> = {
  clarify: "Clarify",
  implement: "Implement",
  gates: "Gates",
  review: "Review",
  merge: "Merge",
};

export const sessionStepLabel = (step: PipelineStep): string => LABEL[step] ?? step;

const gatesKey = (prId: string) => ["github", "gates", prId] as const;
const noQuestions: InboxItem[] = [];

/** The pull request's gates, kept fresh by `pr_gates.updated`; null where there is no record. */
function usePrGates(prId: string | null): PrGatesResponse | null {
  const client = useClient();
  const queryClient = useQueryClient();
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

/** The pull request's live details, shared with the GitHub panel's (same query). */
function usePrDetails(prId: string | null): GithubPrDetails | null {
  const client = useClient();
  const { data } = useQuery({
    queryKey: ["github", "pr", prId ?? ""],
    queryFn: () => client.github.pr(prId ?? ""),
    enabled: prId !== null,
    retry: false,
    refetchInterval: 30_000,
  });
  return data ?? null;
}

export interface SessionRail {
  trail: GateTrailStep[];
  workers: ReadonlyMap<string, RailWorker>;
  gates: PrGatesResponse | null;
  pr: GithubPrDetails | null;
  prId: string | null;
  clarify: SessionClarify | null;
  hold: SessionReviewHold | null;
  /** The review session: the one running, else the one recorded for the pull request. */
  reviewer: Session | undefined;
  /** Questions to you that wait for an answer, oldest first. */
  questions: InboxItem[];
  headline: RailHeadline;
}

export function useSessionRail(session: Session): SessionRail {
  const project = useProject(session.projectId);
  const prId =
    session.projectId && session.pr ? githubPrId(session.projectId, session.pr.number) : null;
  const gates = usePrGates(prId);
  const pr = usePrDetails(prId);
  const hold = useReviewHold(session);
  const clarify = useSessionClarify(session, project);
  const reviewerId = hold?.sessionId ?? gates?.record?.review?.sessionId ?? null;
  const { session: reviewer } = useSessionLookup(reviewerId ?? undefined);
  const inbox = useSnapshotData((s) => s.inbox, noQuestions);
  const questions = useMemo(
    () =>
      inbox
        .filter((i) => i.kind === "question" && i.status === "open" && i.sessionId === session.id)
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)),
    [inbox, session.id],
  );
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
  const headline = useMemo(() => {
    const checks = session.checks;
    return railHeadline({
      trail,
      label: sessionStepLabel,
      openQuestions: questions.length,
      firstQuestion: questions[0]?.title ?? null,
      failingGates: gateChips(gates, checks)
        .filter((c) => c.status === "failed")
        .map((c) => c.name),
      reviewer: reviewer ? { status: reviewer.status, result: reviewer.result ?? null } : null,
      pr: session.pr
        ? {
            state: pr?.state ?? session.pr.state,
            mergeable: pr?.mergeable ?? null,
            checks: pr?.checks.state ?? null,
          }
        : null,
      checksOff: Boolean(checks && !checks.untilPass),
      canTurnOnChecks: Boolean(checks && checks.commands.length > 0),
    });
  }, [trail, questions, gates, reviewer, pr, session.pr, session.checks]);
  return {
    trail,
    workers,
    gates,
    pr,
    prId,
    clarify,
    hold,
    reviewer,
    questions,
    headline,
  };
}
