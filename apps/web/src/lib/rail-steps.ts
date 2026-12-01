import {
  type ChecksState,
  type GateResult,
  type GateState,
  type GateTrailStep,
  gateFails,
  gateName,
  type Mergeable,
  type PipelineStep,
  type PrGatesResponse,
  type ReviewDecision,
  type SessionChecks,
} from "@codefactory/contracts";
import type { RailTone } from "./rail-headline";

/**
 * What the gate rail's parts read from a trail beyond the trail itself (gated flows §16.5): the
 * tone of each state, which steps fold away in the panel, the compact bar's segments, the merge
 * checklist and the gate chips. Pure, so each rule is tested without a screen.
 */

/** Each gate state's colour family, shared by the nodes' meaning and the compact bar. */
export const STATE_TONE: Record<GateState, RailTone> = {
  locked: "muted",
  working: "running",
  checking: "running",
  waiting_person: "waiting",
  passed: "done",
  passed_assumed: "waiting",
  failed: "failed",
  skipped: "muted",
  off: "muted",
};

/**
 * Whether a step folds to one line in the panel: a passed or skipped step before the one the
 * work is at (every passed or skipped step once nothing is current, as for finished work). The
 * current step, a failed one and an assumption never fold.
 */
export function foldsAway(trail: readonly GateTrailStep[], index: number): boolean {
  const step = trail[index];
  if (!step || (step.state !== "passed" && step.state !== "skipped")) return false;
  const at = trail.findIndex((s) => s.current);
  return at === -1 || index < at;
}

export interface RailSegment {
  step: PipelineStep;
  state: GateState;
  tone: RailTone;
  current: boolean;
  /** "Gates: Failed. `Tests` failed (exit 1).", for the segment's tooltip and screen readers. */
  text: string;
}

/** One segment per step for the compact bar, in the trail's order. */
export function railSegments(
  trail: readonly GateTrailStep[],
  label: (step: PipelineStep) => string,
  stateLabel: (state: GateState) => string,
): RailSegment[] {
  return trail.map((s) => ({
    step: s.step,
    state: s.state,
    tone: STATE_TONE[s.state],
    current: s.current,
    text: `${label(s.step)}: ${stateLabel(s.state)}${s.detail ? `. ${s.detail}` : ""}`,
  }));
}

/** One thing a merge needs. `ok` null: not known yet, or still running. */
export interface MergeCheck {
  id: "ci" | "gates" | "review" | "conflicts";
  label: string;
  ok: boolean | null;
  detail: string;
}

export interface MergeFacts {
  /** GitHub's checks on the head; null when the pull request isn't read yet. */
  ci: ChecksState | null;
  mergeable: Mergeable | null;
  reviewDecision: ReviewDecision | null;
  /** The trail's Gates and Review states; null for a flow without that step. */
  gates: GateState | null;
  review: GateState | null;
}

function ciCheck(ci: ChecksState | null): MergeCheck {
  const label = "CI";
  if (ci === "success") return { id: "ci", label, ok: true, detail: "Passing" };
  if (ci === "none") return { id: "ci", label, ok: true, detail: "No CI checks" };
  if (ci === "failure") return { id: "ci", label, ok: false, detail: "Failing" };
  return { id: "ci", label, ok: null, detail: ci === "pending" ? "Running" : "Not read yet" };
}

function gatesCheck(state: GateState | null): MergeCheck {
  const label = "Gates";
  if (state === "passed") return { id: "gates", label, ok: true, detail: "Passed" };
  if (state === "off") return { id: "gates", label, ok: true, detail: "Off: nothing checked" };
  if (state === "failed") return { id: "gates", label, ok: false, detail: "Failing" };
  if (state === "checking") return { id: "gates", label, ok: null, detail: "Running" };
  return { id: "gates", label, ok: false, detail: "Not run yet" };
}

function reviewCheck(state: GateState | null, decision: ReviewDecision | null): MergeCheck {
  const label = "Review";
  if (decision === "changes_requested") {
    return { id: "review", label, ok: false, detail: "Changes requested on GitHub" };
  }
  if (state === "passed") return { id: "review", label, ok: true, detail: "Reviewed" };
  if (state === "skipped") return { id: "review", label, ok: true, detail: "Not required" };
  if (decision === "approved")
    return { id: "review", label, ok: true, detail: "Approved on GitHub" };
  return { id: "review", label, ok: false, detail: "Not reviewed yet" };
}

function conflictsCheck(mergeable: Mergeable | null): MergeCheck {
  const label = "No conflicts";
  if (mergeable === "mergeable") return { id: "conflicts", label, ok: true, detail: "Mergeable" };
  if (mergeable === "conflicting") {
    return { id: "conflicts", label, ok: false, detail: "Has merge conflicts" };
  }
  return { id: "conflicts", label, ok: null, detail: "GitHub hasn't worked it out yet" };
}

/** What merging needs, each ticked, missing or not known yet. */
export function mergeChecklist(facts: MergeFacts): MergeCheck[] {
  const checks = [ciCheck(facts.ci), gatesCheck(facts.gates)];
  if (facts.review !== null) checks.push(reviewCheck(facts.review, facts.reviewDecision));
  checks.push(conflictsCheck(facts.mergeable));
  return checks;
}

/** One gate, as a chip on the Gates card. */
export interface GateChip {
  name: string;
  status: "passed" | "failed" | "pending";
  /** How long it ran, when recorded. */
  durationMs: number | null;
  /** The recorded result, for its output; null for a turn gate, which keeps only its name. */
  result: GateResult | null;
}

/** The `pr` gate results on the head the standing is about (the newest head recorded). */
export function headResults(gates: PrGatesResponse | null): GateResult[] {
  const record = gates?.record ?? null;
  const head = record?.diffRules?.head ?? gates?.standing.head ?? null;
  return (record?.gates ?? []).filter((r) => r.head === head && r.source === "pr");
}

/**
 * The gates as chips: the pull request's results on its head, or before there is one, the
 * session's checks with how their last run ended (only failing names are recorded then).
 */
export function gateChips(
  gates: PrGatesResponse | null,
  checks: SessionChecks | null | undefined,
): GateChip[] {
  const results = headResults(gates);
  if (results.length > 0) {
    return results.map((r) => ({
      name: r.name ?? r.command,
      status: gateFails(r) ? "failed" : "passed",
      durationMs: r.durationMs ?? null,
      result: r,
    }));
  }
  if (gates || !checks?.untilPass) return [];
  const failing = new Set(checks.lastRun?.failing ?? []);
  return checks.commands.map((c) => ({
    name: gateName(c),
    status: !checks.lastRun ? "pending" : failing.has(gateName(c)) ? "failed" : "passed",
    durationMs: null,
    result: null,
  }));
}
