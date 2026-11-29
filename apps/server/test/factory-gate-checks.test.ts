import {
  type DiffRuleFinding,
  FactoryLimits,
  FactoryTuning,
  type GateAllowance,
  type GateResult,
  type ProjectCheck,
  type ReviewVerdict,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { evaluateChecks } from "../src/services/factory/checks";
import {
  type DiffRuleInputs,
  type GateInputs,
  TESTS_GATE_WAITING,
} from "../src/services/factory/gate-checks";
import type { FactoryPr } from "../src/services/factory/github-port";

/**
 * The merge checks that read the gates on the pull request (§10.1): `gates`, `diff_rules`, and
 * what a `tests` or `security` gate means for `test_results` and `security`.
 */

const at = "2026-11-30T10:00:00.000Z";
const HEAD = "abc1234";
const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };
const AUDIT: ProjectCheck = { command: "pnpm audit", name: "Deps", kind: "security", stage: "pr" };
const BUILD: ProjectCheck = { command: "pnpm build", stage: "pr" };

const result = (gate: ProjectCheck, patch: Partial<GateResult> = {}): GateResult => ({
  command: gate.command,
  ...(gate.name ? { name: gate.name } : {}),
  kind: gate.kind ?? "other",
  source: "pr",
  head: HEAD,
  status: "passed",
  exitCode: 0,
  at,
  ...patch,
});
const failed = (gate: ProjectCheck, patch: Partial<GateResult> = {}) =>
  result(gate, { status: "failed", exitCode: 1, outputTail: "1 test failed", ...patch });

const approve: ReviewVerdict = {
  verdict: "approve",
  summary: "Looks good",
  criteria: [{ criterion: "works", met: true }],
  vision: { aligned: true },
  tests: { adequate: true },
  security: { concerns: [] },
  lessons: [],
};

const pr = (patch: Partial<FactoryPr> = {}): FactoryPr => ({
  ref: { number: 7, url: "https://github.com/acme/app/pull/7", state: "open" },
  title: "Add a counter",
  body: "Fixes #3\n\n## Test results\n- `pnpm test`: 12 passed",
  headSha: HEAD,
  headBranch: "codefactory/counter",
  checks: "success",
  failedChecks: [],
  mergeable: "mergeable",
  additions: 40,
  deletions: 3,
  files: ["src/counter.ts", "test/counter.test.ts"],
  ...patch,
});

const NO_GATES: GateInputs = { defined: [], results: [], waiting: null };
const NO_FINDINGS: DiffRuleInputs = {
  result: { head: HEAD, findings: [], unchecked: [], partial: false, at },
  allowances: [],
};

function checks(patch: Partial<Parameters<typeof evaluateChecks>[0]> = {}) {
  const r = evaluateChecks({
    pr: pr(),
    issueTitle: "Add a counter",
    review: approve,
    approvedHead: HEAD,
    reviewer: "codex",
    type: "feature",
    evidence: null,
    testOutput: null,
    audit: null,
    auditConfigured: false,
    ciTimedOut: true,
    limits: FactoryLimits.parse({}),
    tuning: FactoryTuning.parse({}),
    largeChange: null,
    areas: { globs: [], topics: [] },
    gates: NO_GATES,
    diffRules: NO_FINDINGS,
    now: at,
    ...patch,
  });
  const by = Object.fromEntries(r.checks.map((c) => [c.name, c]));
  return { ...r, by, names: r.checks.map((c) => c.name) };
}
const gates = (defined: ProjectCheck[], results: GateResult[], waiting: string | null = null) => ({
  gates: { defined, results, waiting },
});

describe("the gates check", () => {
  it("is skipped in a project without pull request gates, and changes nothing else", () => {
    const r = checks();
    expect(r.outcome).toBe("pass");
    expect(r.by.gates).toMatchObject({ state: "skipped" });
    expect(r.by.diff_rules).toMatchObject({ state: "pass", detail: null });
    // The heading still counts where no `tests` gate is defined.
    expect(r.by.test_results).toMatchObject({
      state: "pass",
      detail: "Test results in the PR description",
    });
    expect(r.names).toEqual([
      "protected_paths",
      "size",
      "ci",
      "gates",
      "diff_rules",
      "review",
      "tests",
      "test_results",
      "security",
      "ui_evidence",
    ]);
  });

  it("records neither new check for a caller that gives no gates", () => {
    const r = checks({ gates: undefined, diffRules: undefined });
    expect(r.names).not.toContain("gates");
    expect(r.names).not.toContain("diff_rules");
    expect(r.outcome).toBe("pass");
  });

  it("waits until every gate ran on the head, saying what it waits for", () => {
    const none = checks(gates([BUILD, TESTS], []));
    expect(none.outcome).toBe("pending");
    expect(none.by.gates).toMatchObject({
      state: "pending",
      detail: "Waiting to run pnpm build, Tests",
    });
    const some = checks(gates([BUILD, TESTS], [result(BUILD)], "Running Tests"));
    expect(some.by.gates).toMatchObject({ state: "pending", detail: "Running Tests" });
    const all = checks(gates([BUILD, TESTS], [result(BUILD), result(TESTS)]));
    expect(all.by.gates).toMatchObject({ state: "pass", detail: "2 pull request gates passed" });
    expect(all.outcome).toBe("pass");
  });

  it("fails on a gate that failed or timed out, with the end of its output", () => {
    const r = checks(gates([BUILD, TESTS], [result(BUILD), failed(TESTS)]));
    expect(r.outcome).toBe("fail");
    expect(r.by.gates).toMatchObject({
      state: "fail",
      detail: "Tests failed (exit 1). Tests: 1 test failed",
    });
    const slow = result(BUILD, { status: "timed_out", exitCode: null });
    expect(checks(gates([BUILD], [slow])).by.gates?.detail).toBe("pnpm build timed out");
    // A failure counts even while another gate hasn't run yet.
    expect(checks(gates([BUILD, TESTS], [failed(BUILD)])).by.gates?.state).toBe("fail");
  });

  it("lets a gate that is red on the default branch too fail nothing", () => {
    const r = checks(gates([BUILD, TESTS], [failed(BUILD, { onBase: true }), result(TESTS)]));
    expect(r.outcome).toBe("pass");
    expect(r.by.gates).toMatchObject({
      state: "pass",
      detail: "2 pull request gates passed (pnpm build fails on the default branch too)",
    });
  });

  it("is skipped for a revert that is exactly the reverse of its merge", () => {
    // No worktree exists for such a revert, and the default branch is red until it merges.
    const exact = { defined: [BUILD, TESTS, AUDIT], results: [], waiting: null, exactRevert: true };
    const r = checks({ gates: exact, revert: true });
    expect(r.by.gates).toMatchObject({
      state: "skipped",
      detail: "An exact revert: its own CI run is the evidence",
    });
    // Its other checks don't wait on gates that never run.
    expect(r.by.test_results?.detail).toMatch(/^A revert: its own CI run/);
    expect(r.by.security?.state).toBe("pass");
    expect(r.outcome).toBe("pass");
    // A revert that isn't exact waits for its gates like any change.
    const inexact = checks({ ...gates([BUILD], []), revert: true });
    expect(inexact.by.gates?.state).toBe("pending");
  });

  it("reads only results of the project's own gates", () => {
    // The audit command's result is a `security` gate of another source: it isn't a `pr` gate.
    const audit = result({ command: "pnpm build" }, { source: "audit" });
    expect(checks(gates([BUILD], [audit])).by.gates?.state).toBe("pending");
  });
});

describe("test results with a tests gate", () => {
  it("waits on the gate and no longer counts the heading or attached output", () => {
    const r = checks({ ...gates([TESTS], []), testOutput: true });
    expect(r.by.test_results).toMatchObject({ state: "pending", detail: TESTS_GATE_WAITING });
    expect(TESTS_GATE_WAITING).toBe(
      "Waiting on the tests gate; the Test results heading no longer counts",
    );
    expect(r.outcome).toBe("pending");
  });

  it("passes and fails with the gate", () => {
    const passed = checks(gates([TESTS], [result(TESTS)]));
    expect(passed.by.test_results).toMatchObject({
      state: "pass",
      detail: "The tests gate passed on the head",
    });
    expect(passed.outcome).toBe("pass");
    const red = checks(gates([TESTS], [failed(TESTS)]));
    expect(red.by.test_results).toMatchObject({
      state: "fail",
      detail: "The tests gate failed: Tests failed (exit 1)",
    });
    // Red on the default branch too: not this change's failure.
    const inherited = checks(gates([TESTS], [failed(TESTS, { onBase: true })]));
    expect(inherited.by.test_results?.state).toBe("pass");
    expect(inherited.outcome).toBe("pass");
  });

  it("leaves projects without a tests gate, and reverts, as they were", () => {
    const other = checks({ ...gates([BUILD], [result(BUILD)]), pr: pr({ body: "No heading" }) });
    expect(other.by.test_results).toMatchObject({ state: "pending" });
    const revert = checks({ ...gates([TESTS], []), revert: true });
    expect(revert.by.test_results?.detail).toMatch(/^A revert: its own CI run/);
  });
});

describe("security with security gates", () => {
  it("waits for them, fails with them, and still hears the reviewer and the audit", () => {
    expect(checks(gates([AUDIT], [])).by.security).toMatchObject({
      state: "pending",
      detail: "Security gates not run yet",
    });
    expect(checks(gates([AUDIT], [failed(AUDIT)])).by.security).toMatchObject({
      state: "fail",
      detail: "The security gate failed: Deps failed (exit 1)",
    });
    expect(checks(gates([AUDIT], [result(AUDIT)])).by.security?.state).toBe("pass");
    const concerns = { ...approve, security: { concerns: ["Logs a token"] } };
    const flagged = checks({ ...gates([AUDIT], [result(AUDIT)]), review: concerns });
    expect(flagged.by.security).toMatchObject({ state: "fail", detail: "Reviewer: Logs a token" });
    const audited = checks({
      ...gates([AUDIT], [result(AUDIT)]),
      auditConfigured: true,
      audit: { ok: false, detail: "2 high" },
    });
    expect(audited.by.security?.detail).toBe("Audit failed: 2 high");
  });
});

describe("the diff rules check", () => {
  const finding = (path: string, text = "// @ts-ignore"): DiffRuleFinding => ({
    key: `suppression:${path}:${text}`,
    rule: "suppression",
    path,
    line: 12,
    text,
  });
  const allow = (f: DiffRuleFinding): GateAllowance => ({
    key: f.key,
    rule: f.rule,
    path: f.path,
    text: f.text,
    by: "user",
    reason: "Upstream types are wrong",
    at,
  });
  const rules = (
    findings: DiffRuleFinding[],
    allowances: GateAllowance[] = [],
    extra: Partial<NonNullable<DiffRuleInputs["result"]>> = {},
  ) => ({
    diffRules: {
      result: { head: HEAD, findings, unchecked: [], partial: false, at, ...extra },
      allowances,
    },
  });
  const a = finding("src/a.ts");
  const b = finding("src/b.ts");

  it("waits until the head's changes were read", () => {
    const r = checks({ diffRules: { result: null, allowances: [] } });
    expect(r.by.diff_rules).toMatchObject({ state: "pending" });
    expect(r.outcome).toBe("pending");
  });

  it("fails on a finding, naming where it is and that only a person can allow it", () => {
    const r = checks(rules([a]));
    expect(r.outcome).toBe("fail");
    expect(r.by.diff_rules).toMatchObject({
      state: "fail",
      detail:
        "1 finding: src/a.ts:12 new suppression (// @ts-ignore). Remove it or fix what it hides; only a person can allow one",
    });
  });

  it("passes once every finding is allowed, and not while one isn't", () => {
    expect(checks(rules([a, b], [allow(a)])).by.diff_rules?.state).toBe("fail");
    expect(checks(rules([a, b], [allow(a)])).by.diff_rules?.detail).toMatch(/^1 finding: src\/b/);
    const r = checks(rules([a, b], [allow(a), allow(b)]));
    expect(r.outcome).toBe("pass");
    expect(r.by.diff_rules).toMatchObject({
      state: "pass",
      detail: "2 findings allowed by a person",
    });
  });

  it("needs a new allowance for a finding that changed", () => {
    // The line was edited on a later head: another finding, which the old allowance doesn't cover.
    const changed = finding("src/a.ts", "// @ts-ignore: later");
    expect(checks(rules([changed], [allow(a)])).by.diff_rules?.state).toBe("fail");
  });

  it("says what it couldn't read, without failing on it", () => {
    const r = checks(rules([], [], { unchecked: ["assets/big.bin"], partial: true }));
    expect(r.by.diff_rules).toMatchObject({
      state: "pass",
      detail:
        "1 file not read, GitHub sent no patch (assets/big.bin); GitHub cut the list of changes short, so not everything was read",
    });
  });

  it("is skipped for a revert that is exactly the reverse of its merge", () => {
    const r = checks({ ...rules([], [], { exactRevert: true }), revert: true });
    expect(r.by.diff_rules).toMatchObject({ state: "skipped" });
    // A revert that isn't exact is read like any change.
    expect(checks({ ...rules([a]), revert: true }).by.diff_rules?.state).toBe("fail");
  });
});
