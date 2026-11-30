import {
  type DiffRule,
  type DiffRuleFinding,
  type FactoryItem,
  type GateAllowance,
  type GateResult,
  type GatesStanding,
  gateFails,
} from "@codefactory/contracts";

/**
 * What the Gates step of a factory item shows (§10.1, Gates on the pull request), read from the
 * item alone: where its `gates` and `diff_rules` merge checks stand, the gate results of the head
 * they are about, the diff rules' findings and the allowances a person recorded.
 */

/** A diff rule, for people. */
export const DIFF_RULE_LABEL: Record<DiffRule, string> = {
  suppression: "Suppression added",
  tests_off: "Test switched off",
  gate_config: "Gate config changed",
  placeholder: "Placeholder added",
};

/**
 * Where the item's gates stand, from its `gates` and `diff_rules` merge checks: failed when
 * either failed, checking while either is pending, passed when one passed, and skipped when the
 * project has no pull request gates and nothing was read. Null before the checks exist (no pull
 * request yet, or an item from before the gates).
 */
export function gatesStanding(item: Pick<FactoryItem, "checks">): GatesStanding | null {
  const states = item.checks
    .filter((c) => c.name === "gates" || c.name === "diff_rules")
    .map((c) => c.state);
  if (states.length === 0) return null;
  if (states.includes("fail")) return "failed";
  if (states.includes("pending")) return "checking";
  return states.includes("pass") ? "passed" : "skipped";
}

/**
 * Whether the item's Gates step passed on the diff rules alone: its `gates` check was skipped
 * (the project sets no pull request gates) and its `diff_rules` check passed. An exact revert,
 * which skips both, isn't this.
 */
export function diffRulesOnly(item: Pick<FactoryItem, "checks">): boolean {
  const state = (name: "gates" | "diff_rules") => item.checks.find((c) => c.name === name)?.state;
  return state("gates") === "skipped" && state("diff_rules") === "pass";
}

/** One finding, with the allowance that covers it when a person recorded one. */
export interface FindingRow {
  finding: DiffRuleFinding;
  allowance: GateAllowance | null;
}

/** What was checked at the Gates step. */
export interface GatesDetail {
  /** The head the results are of; null when nothing ran or was read yet. */
  head: string | null;
  /** The gate results of that head: the project's `pr` gates, then the audit. */
  results: GateResult[];
  /** The diff rules' findings on the head they last read. */
  findings: FindingRow[];
  /** Files the diff rules couldn't read. */
  unchecked: string[];
  /** The diff rules read only part of the change. */
  partial: boolean;
  /** The head is an exact revert: the rules and the gates weren't run on it. */
  exactRevert: boolean;
}

/** The gate results, findings and allowances the Gates step shows for the item. */
export function gatesDetail(
  item: Pick<FactoryItem, "gates" | "diffRules" | "allowances">,
): GatesDetail {
  const rules = item.diffRules;
  // The head the diff rules last read is the pull request's; without one, the newest result's.
  const newest = [...item.gates].sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  const head = rules?.head ?? newest?.head ?? null;
  const results = item.gates
    .filter((r) => r.head === head)
    .sort((a, b) => Number(a.source === "audit") - Number(b.source === "audit"));
  const byKey = new Map(item.allowances.map((a) => [a.key, a]));
  return {
    head,
    results,
    findings: (rules?.findings ?? []).map((finding) => ({
      finding,
      allowance: byKey.get(finding.key) ?? null,
    })),
    unchecked: rules?.unchecked ?? [],
    partial: rules?.partial ?? false,
    exactRevert: rules?.exactRevert ?? false,
  };
}

/** How one gate ended, in a few words: "passed", "failed (exit 1)", "timed out". */
export function gateOutcome(result: GateResult): string {
  if (result.status === "passed") return "passed";
  const how =
    result.status === "timed_out" ? "timed out" : `failed (exit ${result.exitCode ?? "?"})`;
  return gateFails(result) ? how : `${how}, as on the default branch`;
}

/** Whether the item's pull request can still take an allowance (the server's own rule). */
export function canAllow(item: Pick<FactoryItem, "pr">): boolean {
  return item.pr?.state === "open" || item.pr?.state === "draft";
}
