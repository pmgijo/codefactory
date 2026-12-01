import type {
  ChecksState,
  GateTrailStep,
  GitHubPrRef,
  Mergeable,
  PipelineStep,
  SessionResult,
  SessionStatus,
} from "@codefactory/contracts";
import { plural } from "./format";

/**
 * The gate rail's headline (gated flows §16.5): one line that says where a piece of work stands,
 * in words, with at most one thing to do about it. Read from the trail and what is recorded
 * beside it (open questions, failing gates, the reviewer's session, the pull request). Pure, so
 * every case is tested without a screen; the view maps the action to an existing control.
 */

/** The colour family the headline reads in, from the status tokens. */
export type RailTone = "done" | "running" | "waiting" | "failed" | "muted";

/** What the headline's button does; each maps to an action the app already has. */
export type RailActionKind =
  /** Open the question card that waits (the session view's `?item=`). */
  | "answer"
  /** Open what the gates checked (the Gates node's detail). */
  | "show_failures"
  /** Open "Review with another agent" again. */
  | "retry_review"
  /** The gated merge, so "Merge anyway" still applies. */
  | "merge"
  /** Switch the session's Checks back on (`updateSession`). */
  | "turn_on_checks";

export interface RailHeadline {
  tone: RailTone;
  text: string;
  action: { kind: RailActionKind; label: string } | null;
}

/** The review session's state, when the work has one (running, or the record's review). */
export interface ReviewerFacts {
  status: SessionStatus;
  /** What it reported with `finish`; null before it did, or when it never did. */
  result: Pick<SessionResult, "outcome" | "summary"> | null;
}

export interface HeadlineFacts {
  trail: readonly GateTrailStep[];
  label: (step: PipelineStep) => string;
  /** Questions to the person that wait for an answer. */
  openQuestions: number;
  /** What the first of them asks, when known (its card's title). */
  firstQuestion?: string | null;
  /** The gates that fail on the head, by name. */
  failingGates: readonly string[];
  reviewer: ReviewerFacts | null;
  /** The pull request, with what GitHub says about merging it; null before there is one. */
  pr: {
    state: GitHubPrRef["state"];
    mergeable: Mergeable | null;
    checks: ChecksState | null;
  } | null;
  /** The session's Checks are switched off. */
  checksOff: boolean;
  /** There are checks to switch back on, and the control exists. */
  canTurnOnChecks: boolean;
}

const STOPPED: readonly SessionStatus[] = ["stopped", "failed"];

const say = (
  tone: RailTone,
  text: string,
  action: RailHeadline["action"] = null,
): RailHeadline => ({ tone, text, action });

/** Where the reviewer left the work, when it stopped without a verdict or asked for changes. */
function reviewHeadline(reviewer: ReviewerFacts, at: string): RailHeadline | null {
  const retry = { kind: "retry_review" as const, label: "Retry review" };
  if (STOPPED.includes(reviewer.status) && !reviewer.result) {
    const how = reviewer.status === "failed" ? "failed" : "was stopped";
    return say("failed", `Stopped at ${at}: the reviewer ${how}`, retry);
  }
  if (reviewer.result && reviewer.result.outcome !== "success") {
    return say("waiting", `${at}: ${reviewer.result.summary}`);
  }
  return null;
}

/** The headline for a piece of work. The first case that applies wins, most pressing first. */
export function railHeadline(facts: HeadlineFacts): RailHeadline {
  const { trail, label, pr } = facts;
  const current = trail.find((s) => s.current) ?? null;
  const failed = trail.find((s) => s.state === "failed") ?? null;
  if (pr?.state === "merged") return say("done", "Merged");
  if (pr?.state === "closed") return say("muted", "Closed without merging");

  if (facts.openQuestions > 0) {
    const n = facts.openQuestions;
    // One question reads as what it asks; more as how many.
    const what = n === 1 && facts.firstQuestion ? facts.firstQuestion : plural(n, "question");
    return say("waiting", `Waiting on you: ${what}`, {
      kind: "answer",
      label: "Answer",
    });
  }

  if (failed?.step === "gates") {
    const names = facts.failingGates;
    const what =
      names.length > 0 ? names.join(", ") : (failed.detail ?? "a gate or a diff rule fails");
    return say("failed", `Gates failing: ${what}`, {
      kind: "show_failures",
      label: "Show failures",
    });
  }

  const reviewStep = trail.find((s) => s.step === "review");
  if (facts.reviewer && reviewStep && reviewStep.state !== "skipped") {
    const said = reviewHeadline(facts.reviewer, label("review"));
    if (said) return said;
  }

  if (failed) {
    return say(
      "failed",
      `Stopped at ${label(failed.step)}${failed.detail ? `: ${failed.detail}` : ""}`,
    );
  }

  if (current?.step === "merge" && pr && (pr.state === "open" || pr.state === "draft")) {
    if (pr.state === "draft") return say("muted", "Draft: mark it ready for review to merge");
    if (pr.mergeable === "conflicting") return say("failed", "Can't merge: it has merge conflicts");
    if (pr.checks === "failure") return say("failed", "Can't merge yet: CI is failing");
    if (pr.checks === "pending") return say("running", "Waiting for CI to finish");
    if (current.state === "waiting_person" || current.state === "passed") {
      return say("done", "Ready to merge", { kind: "merge", label: "Merge" });
    }
  }

  if (facts.checksOff) {
    return say(
      "muted",
      "Checks are off for this session",
      facts.canTurnOnChecks ? { kind: "turn_on_checks", label: "Turn on" } : null,
    );
  }

  if (!current) {
    const last = trail[trail.length - 1];
    return last?.state === "passed" ? say("done", "Done") : say("muted", "Not started");
  }
  const at = label(current.step);
  const note = current.detail ? `: ${current.detail}` : "";
  switch (current.state) {
    case "working":
      return say("running", `${at} in progress${note}`);
    case "checking":
      return say("running", `${at} running${note}`);
    case "waiting_person":
      return say("waiting", `Waiting on you at ${at}${note}`);
    case "passed_assumed":
      return say("waiting", `${at} went ahead on an assumption${note}`);
    case "locked":
      return say("muted", `Next: ${at}`);
    default:
      return say("muted", `${at}${note}`);
  }
}
