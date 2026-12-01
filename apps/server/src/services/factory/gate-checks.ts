import {
  type DiffRule,
  type DiffRulesResult,
  type GateAllowance,
  type GateResult,
  gateFails,
  gateName,
  type MergeCheckState,
  type ProjectCheck,
  unallowedFindings,
} from "@codefactory/contracts";

/**
 * What the merge checks make of the gates on the pull request (§10.1, Gates on the pull
 * request): the `gates` and `diff_rules` checks, and what a `tests` or `security` gate means for
 * `test_results` and `security`. Pure, like `checks.ts`, which calls these.
 */

/** The project's `pr` gates and where they stand on the pull request's head. */
export interface GateInputs {
  /** The project's `pr` gates, in order; empty when it defines none. */
  defined: ProjectCheck[];
  /** The results recorded for the pull request's head. */
  results: GateResult[];
  /** While some haven't run on the head: what they wait for, or that they are running. */
  waiting: string | null;
  /**
   * The head is a revert that is exactly the reverse of the merge it reverts: the gates aren't
   * run on it. It restores code they passed on before, and its own CI run is the evidence.
   */
  exactRevert?: boolean;
}

/** What the diff rules found on the pull request's head, and what a person allowed. */
export interface DiffRuleInputs {
  /** Null while the head's changes haven't been read. */
  result: DiffRulesResult | null;
  allowances: GateAllowance[];
}

export interface CheckVerdict {
  state: MergeCheckState;
  detail: string | null;
}

/** The `test_results` check's detail while a `tests` gate hasn't passed on the head yet. */
export const TESTS_GATE_WAITING =
  "Waiting on the tests gate; the Test results heading no longer counts";

const RULE_LABEL: Record<DiffRule, string> = {
  suppression: "new suppression",
  tests_off: "test switched off",
  gate_config: "gate config changed",
  placeholder: "placeholder",
};

/** Most findings and failed gates a check's detail names. */
const LISTED = 5;
/** Longest end of a gate's output a check's detail quotes. */
const TAIL = 400;

function list(items: string[]): string {
  return items.length > LISTED
    ? `${items.slice(0, LISTED).join("; ")}; and ${items.length - LISTED} more`
    : items.join("; ");
}

const resultOf = (gate: ProjectCheck, results: readonly GateResult[]) =>
  results.find((r) => r.source === "pr" && r.command === gate.command);

function how(result: GateResult): string {
  const name = result.name ?? result.command;
  return result.status === "timed_out"
    ? `${name} timed out`
    : `${name} failed (exit ${result.exitCode ?? "?"})`;
}

function tail(result: GateResult): string {
  const text = (result.outputTail ?? "").replace(/\s+/g, " ").trim();
  return text.length <= TAIL ? text : `…${text.slice(-TAIL)}`;
}

/** Where a set of gates stands: some failed, some haven't run, or all are through. */
function standing(gates: ProjectCheck[], results: readonly GateResult[]) {
  const found = gates.map((gate) => ({ gate, result: resultOf(gate, results) }));
  return {
    failed: found.flatMap((f) => (f.result && gateFails(f.result) ? [f.result] : [])),
    missing: found.filter((f) => !f.result).map((f) => f.gate),
    // Red on the default branch too: not this change's, so it fails nothing.
    onBase: found.flatMap((f) =>
      f.result?.onBase && f.result.status !== "passed" ? [f.result] : [],
    ),
  };
}

const onBaseNote = (results: GateResult[]) =>
  results.length > 0
    ? ` (${results.map((r) => r.name ?? r.command).join(", ")} ${results.length === 1 ? "fails" : "fail"} on the default branch too)`
    : "";

/** The `gates` check: every `pr` gate passed on the head, or is red on the default branch too. */
export function gatesCheck(g: GateInputs): CheckVerdict {
  const n = g.defined.length;
  if (n === 0) return { state: "skipped", detail: "The project defines no pull request gates" };
  if (g.exactRevert) {
    return { state: "skipped", detail: "An exact revert: its own CI run is the evidence" };
  }
  const s = standing(g.defined, g.results);
  if (s.failed.length > 0) {
    const first = s.failed[0] as GateResult;
    const output = tail(first);
    return {
      state: "fail",
      detail: `${list(s.failed.map(how))}${output ? `. ${first.name ?? first.command}: ${output}` : ""}`,
    };
  }
  if (s.missing.length > 0) {
    const names = s.missing.map(gateName).join(", ");
    return { state: "pending", detail: g.waiting ?? `Waiting to run ${names}` };
  }
  return {
    state: "pass",
    detail: `${n} pull request gate${n === 1 ? "" : "s"} passed${onBaseNote(s.onBase)}`,
  };
}

/**
 * What the project's gates of one kind say, for the check that kind feeds (`tests` feeds
 * `test_results`, `security` feeds `security`). Null when the project has no `pr` gate of the kind.
 */
function kindCheck(
  g: GateInputs,
  kind: "tests" | "security",
  waiting: string,
): CheckVerdict | null {
  const gates = g.defined.filter((c) => c.kind === kind);
  if (gates.length === 0 || g.exactRevert) return null;
  const s = standing(gates, g.results);
  if (s.failed.length > 0) {
    return { state: "fail", detail: `The ${kind} gate failed: ${list(s.failed.map(how))}` };
  }
  if (s.missing.length > 0) return { state: "pending", detail: waiting };
  return { state: "pass", detail: `The ${kind} gate passed on the head${onBaseNote(s.onBase)}` };
}

/** A project with a `tests` gate at the `pr` stage: the gate decides `test_results`. */
export function testsGateCheck(g: GateInputs): CheckVerdict | null {
  return kindCheck(g, "tests", TESTS_GATE_WAITING);
}

/** A project with `security` gates at the `pr` stage: they count for `security`. */
export function securityGateCheck(g: GateInputs): CheckVerdict | null {
  return kindCheck(g, "security", "Security gates not run yet");
}

/** The `diff_rules` check: no finding, or each one allowed by a person. */
export function diffRulesCheck(d: DiffRuleInputs): CheckVerdict {
  const r = d.result;
  if (!r) return { state: "pending", detail: "Reading the pull request's changed lines" };
  if (r.exactRevert) {
    return {
      state: "skipped",
      detail: "An exact revert: it restores lines that were reviewed before",
    };
  }
  const open = unallowedFindings(r.findings, d.allowances);
  if (open.length > 0) {
    const named = open.map(
      (f) => `${f.path}${f.line ? `:${f.line}` : ""} ${RULE_LABEL[f.rule]} (${f.text})`,
    );
    const one = open.length === 1;
    return {
      state: "fail",
      detail: `${open.length} finding${one ? "" : "s"}: ${list(named)}. Remove ${one ? "it" : "them"} or fix what ${one ? "it hides" : "they hide"}; only a person can allow one`,
    };
  }
  const allowed = r.findings.length;
  const unread = r.unchecked.length;
  const notes = [
    allowed > 0 ? `${allowed} finding${allowed === 1 ? "" : "s"} allowed by a person` : "",
    unread > 0
      ? `${unread} file${unread === 1 ? "" : "s"} not read, GitHub sent no patch (${list(r.unchecked)})`
      : "",
    r.partial ? "GitHub cut the list of changes short, so not everything was read" : "",
  ].filter(Boolean);
  return { state: "pass", detail: notes.length > 0 ? notes.join("; ") : null };
}
