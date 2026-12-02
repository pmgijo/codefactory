import {
  type GatesStanding,
  type GateTrailInput,
  type PrGatesResponse,
  type Project,
  prGates,
  type Session,
  type SessionClarify,
  sessionClarifyStanding,
  sessionReviewOn,
} from "@codefactory/contracts";

/**
 * A session's own work as the gate trail reads it (§16.4): the one place that knows what a
 * session carries. Built from the session, its pull request's gates (when it has a pull request
 * and the server knows them), the review that holds it, its Clarify record (for a session from an
 * issue) and its project. Pure, so what the rail says is tested without a screen.
 */

export interface SessionRailFacts {
  session: Pick<Session, "id" | "status" | "autonomy" | "checks" | "pr" | "role">;
  /** The session's project; undefined while it is loading (or for a session without one). */
  project: Pick<Project, "autonomyMode" | "sessionReview"> | undefined;
  /** The pull request's gates; null before it has one, or from a server that doesn't know them. */
  gates: PrGatesResponse | null;
  /** A review of the session is running in its folder now. */
  reviewing: boolean;
  /** The review CodeFactory or a person started for the pull request, when there is one. */
  reviewSessionId: string | null;
  /**
   * The session's Clarify record (`SessionDetail.clarify`), where Clarify applies to it. Absent or
   * null: it doesn't (or isn't known yet), and the rail has no Clarify step.
   */
  clarify?: SessionClarify | null;
}

/** Whether the session carries work the rail is about: an agent that can change code. */
export function carriesWork(session: Pick<Session, "role" | "autonomy">): boolean {
  return session.role === "agent" && session.autonomy !== "read_only";
}

/**
 * Where the turn gates of a session without a pull request stand: its last run (the checks loop
 * keeps how it ended), Skipped when the project defines no gates, Off when its Checks switch is
 * off, and nothing before the first run.
 */
function turnStanding(session: SessionRailFacts["session"]): GatesStanding | null {
  const checks = session.checks;
  if (noGates(session)) return "skipped";
  if (!checks?.untilPass) return "off";
  if (!checks.lastRun) return null;
  return checks.lastRun.failing.length > 0 ? "failed" : "passed";
}

/**
 * The project defines no gates: a session freezes its project's checks when it starts, and has
 * none (`checks: null`, or no commands) when there were none to freeze. Nothing was switched off.
 */
const noGates = (session: SessionRailFacts["session"]) =>
  !session.checks || session.checks.commands.length === 0;

/** What the rail says when the project defines no gates. */
export const NO_GATES_DETAIL =
  "This project has no gates yet: add checks on its Ground truth page or in .codefactory/project.json";

/** The standing of a pull request's gates, in the trail's words. */
function prStanding(gates: PrGatesResponse): GatesStanding {
  switch (gates.standing.state) {
    case "off":
      return "off";
    case "waiting":
    case "running":
      return "checking";
    case "passed":
      return "passed";
    case "failed":
      return "failed";
  }
}

/** What `gateTrail` reads for a session's work. */
export function sessionTrailInput(facts: SessionRailFacts): GateTrailInput {
  const { session, project, gates, reviewing } = facts;
  const pr = session.pr;
  const open = pr?.state === "open" || pr?.state === "draft";
  const reviewed = Boolean(facts.reviewSessionId);
  // The default review is on by the project's setting; one a person asked for counts too. While
  // the project is still loading nothing is said about it: the review isn't called skipped yet.
  const reviewWanted = reviewing || reviewed || (project ? sessionReviewOn(project) : true);
  // A project without gates reads Skipped with or without a pull request: the server calls a
  // pull request that nothing gated "off", which would read as switched off.
  const standing = noGates(session)
    ? "skipped"
    : pr && gates
      ? prStanding(gates)
      : turnStanding(session);
  // Gates that run, wait or failed hold the work at Gates; `gateTrail` puts it there from Review.
  const heldAtGates = pr && (standing === "checking" || standing === "failed");
  const clarify = facts.clarify ? sessionClarifyStanding(facts.clarify, Boolean(pr)) : null;
  // Before it asked or changed anything, or while its question waits, the session is at Clarify.
  const clarifying = clarify?.state === "working" || clarify?.state === "waiting";
  let step: GateTrailInput["step"] = clarifying ? "clarify" : "implement";
  if (pr?.state === "merged") step = "done";
  else if (pr?.state === "closed") step = "stopped";
  else if (open) {
    step = heldAtGates || reviewing || (reviewWanted && !reviewed) ? "review" : "merge";
  }
  const pending = gates?.standing.state === "waiting" || gates?.standing.state === "running";
  const prGatesDefined = prGates(session.checks?.commands ?? []).length > 0;
  return {
    type: "session",
    step,
    pr: pr ? { state: pr.state } : null,
    gates: standing,
    // Before a pull request the gates already have a standing (the last turn's run), and Off
    // reads as Off from the start.
    gatesEarly: !pr || standing === "off" || standing === "skipped",
    gatesDetail: noGates(session) ? NO_GATES_DETAIL : (gates?.standing.detail ?? null),
    gatesDiffRulesOnly: standing === "passed" && Boolean(pr) && !prGatesDefined,
    reviewSkipped: !reviewWanted,
    clarify,
    // Its merge is the person's, once the gates and the review are through.
    mergeWaitsOnPerson: step === "merge" && !pending,
    builderSessionId: session.id,
    reviewerSessionId: facts.reviewSessionId,
    activeSessionId: reviewing && facts.reviewSessionId ? facts.reviewSessionId : session.id,
  };
}
