import type {
  DiffRulesResult,
  FactoryAllowFindingRequest,
  FactoryItem,
  GateAllowance,
  GateResult,
  MergeCheck,
} from "@codefactory/contracts";

/**
 * The mock client's gates on a pull request (§10.1): one demo item, in verification, whose
 * `pr` gates ran on its head (the tests failed, the types passed) and whose changed lines carry
 * one finding a person can allow. Allowing it is kept in memory.
 */

/** The demo item with a failed gate and a finding: "Coupon total rounds the wrong way" (#59). */
export const GATES_DEMO_ITEM = "fw-13";
const HEAD = "9f3c2a71b6d04e58a1c7";
/** What identifies the demo finding (the server derives a key from its rule, file and line). */
const KEY = "suppression:demo-coupon-42";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const TESTS_OUTPUT = [
  " FAIL  test/coupon.test.ts > coupon totals > rounds half up to the cent",
  "AssertionError: expected 18.99 to be 19",
  "",
  " Test Files  1 failed | 41 passed (42)",
  "      Tests  1 failed | 318 passed (319)",
].join("\n");

function results(): GateResult[] {
  return [
    {
      command: "pnpm test",
      name: "Tests",
      kind: "tests",
      source: "pr",
      head: HEAD,
      status: "failed",
      exitCode: 1,
      durationMs: 48_200,
      outputTail: TESTS_OUTPUT,
      at: minutesAgo(6),
    },
    {
      command: "pnpm typecheck",
      name: "Types",
      kind: "types",
      source: "pr",
      head: HEAD,
      status: "passed",
      exitCode: 0,
      durationMs: 21_400,
      at: minutesAgo(5),
    },
  ];
}

function rules(): DiffRulesResult {
  return {
    head: HEAD,
    findings: [
      {
        key: KEY,
        rule: "suppression",
        path: "src/checkout/coupon.ts",
        line: 42,
        text: "// eslint-disable-next-line no-magic-numbers",
      },
    ],
    unchecked: [],
    partial: false,
    at: minutesAgo(7),
  };
}

/** The demo item's `gates` and `diff_rules` merge checks, as the server would word them. */
function checks(allowed: boolean): MergeCheck[] {
  return [
    {
      name: "gates",
      state: "fail",
      detail: "Tests failed (exit 1). Tests: 1 failed | 318 passed (319)",
      escalate: false,
      at: minutesAgo(5),
    },
    {
      name: "diff_rules",
      state: allowed ? "pass" : "fail",
      detail: allowed
        ? "1 finding allowed by a person"
        : "1 finding: Suppression added in src/checkout/coupon.ts:42. Remove it or fix what it hides; only a person can allow it",
      escalate: false,
      at: minutesAgo(7),
    },
  ];
}

/** The gates of the mock factory's items, with the allowances recorded in this session. */
export function mockGates() {
  const allowances = new Map<string, GateAllowance[]>();
  const has = (itemId: string) => itemId === GATES_DEMO_ITEM;
  return {
    /** The gate fields of an item: the demo item's results, findings and allowances. */
    fields(itemId: string): Pick<FactoryItem, "gates" | "diffRules" | "allowances"> {
      if (!has(itemId)) return { gates: [], diffRules: null, allowances: [] };
      return { gates: results(), diffRules: rules(), allowances: allowances.get(itemId) ?? [] };
    },
    /** The item's merge checks with its gate checks added. */
    checks(itemId: string, others: MergeCheck[]): MergeCheck[] {
      if (!has(itemId)) return others;
      const kept = others.filter((c) => c.name !== "gates" && c.name !== "diff_rules");
      return [...checks((allowances.get(itemId) ?? []).length > 0), ...kept];
    },
    /** Record a person's allowance of one finding, as the server's route does. */
    allow(itemId: string, req: FactoryAllowFindingRequest): void {
      const finding = has(itemId) ? rules().findings.find((f) => f.key === req.key) : undefined;
      if (!finding) throw new Error("That finding isn't on the pull request's head any more");
      const mine = allowances.get(itemId) ?? [];
      if (mine.some((a) => a.key === req.key)) throw new Error("That finding is allowed already");
      const reason = req.reason.trim();
      if (!reason) throw new Error("Say why the finding is all right");
      allowances.set(itemId, [
        ...mine,
        {
          key: finding.key,
          rule: finding.rule,
          path: finding.path,
          text: finding.text,
          by: "user",
          reason,
          at: new Date().toISOString(),
        },
      ]);
    },
  };
}
