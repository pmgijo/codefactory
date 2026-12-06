import type { GateResult, GithubPrDetails, PrGatesResponse, Session } from "@codefactory/contracts";
import { checks } from "./github";
import { mockPrFile } from "./github-pr-diffs";
import { ago, gh, makeSession } from "./helpers";

/**
 * Sessions whose rails show each case of the rail's headline and step cards (gated flows §16.5),
 * beside the fixtures' own: a pull request ready to merge (Storefront, which reviews nothing by
 * itself), one whose review asked for changes and one whose reviewer was stopped (Billing API,
 * which reviews every pull request). With their pull requests, gates and reviewer sessions.
 */

const sf = gh("hearth-co/storefront");
const bl = gh("hearth-co/billing-api");
const wt = (slug: string, s: string) => `C:\\Users\\leon\\.codefactory\\wt\\${slug}\\${s}`;

type AgentInit = Omit<Parameters<typeof makeSession>[0], "role" | "provider"> &
  Partial<Pick<Session, "provider">>;

/** The checks the demo projects run on a pull request: Lint, Tests and Build. */
const CHECKS: Session["checks"] = {
  commands: [
    { command: "pnpm lint", name: "Lint", stage: "pr" },
    { command: "pnpm test", name: "Tests", stage: "pr" },
    { command: "pnpm build", name: "Build", stage: "pr" },
  ],
  untilPass: true,
  maxRounds: 3,
};

const agent = (init: AgentInit): Session =>
  makeSession({ role: "agent", provider: "claude", model: "sonnet", checks: CHECKS, ...init });

export const railDemoSessions: Session[] = [
  agent({
    id: "s-wishlist",
    projectId: "p-storefront",
    status: "completed",
    purpose: "Wishlist button on product cards",
    workKey: "request:wishlist-button",
    cwd: wt("storefront", "wishlist"),
    worktreePath: wt("storefront", "wishlist"),
    branch: "codefactory/wishlist",
    baseBranch: "main",
    pr: sf.pr(59, "Wishlist button on product cards", "open"),
    createdAt: ago(95),
    updatedAt: ago(40),
    endedAt: ago(40),
  }),
  agent({
    id: "s-coupons",
    projectId: "p-billing",
    status: "completed",
    model: "opus",
    purpose: "Coupons on invoices",
    workKey: "request:invoice-coupons",
    cwd: wt("billing-api", "coupons"),
    worktreePath: wt("billing-api", "coupons"),
    branch: "codefactory/invoice-coupons",
    baseBranch: "main",
    pr: bl.pr(60, "Coupons on invoices", "open"),
    createdAt: ago(180),
    updatedAt: ago(70),
    endedAt: ago(70),
  }),
  agent({
    id: "s-refunds",
    projectId: "p-billing",
    status: "completed",
    model: "opus",
    purpose: "Partial refunds",
    workKey: "request:partial-refunds",
    cwd: wt("billing-api", "refunds"),
    worktreePath: wt("billing-api", "refunds"),
    branch: "codefactory/partial-refunds",
    baseBranch: "main",
    pr: bl.pr(61, "Partial refunds", "open"),
    createdAt: ago(150),
    updatedAt: ago(20),
    endedAt: ago(20),
  }),
  // The reviewers: read-only sessions of their own, as "Review with another agent" starts them.
  agent({
    id: "s-coupons-review",
    projectId: "p-billing",
    status: "completed",
    provider: "copilot",
    model: "gpt-6.1-sol",
    autonomy: "read_only",
    purpose: "Review: Coupons on invoices",
    workKey: "review:s-coupons",
    forkedFrom: { sessionId: "s-coupons", checkpoint: null, kind: "review" },
    result: {
      outcome: "partial",
      summary:
        "Request changes: 2 findings, a coupon past its end date still applies (blocking) and the total rounds before the discount",
      at: ago(62),
    },
    createdAt: ago(70),
    updatedAt: ago(62),
    endedAt: ago(62),
  }),
  agent({
    id: "s-refunds-review",
    projectId: "p-billing",
    status: "stopped",
    provider: "copilot",
    model: "gpt-6.1-sol",
    autonomy: "read_only",
    purpose: "Review: Partial refunds",
    workKey: "review:s-refunds",
    forkedFrom: { sessionId: "s-refunds", checkpoint: null, kind: "review" },
    createdAt: ago(20),
    updatedAt: ago(14),
    endedAt: ago(14),
  }),
];

function pr(
  repo: "storefront" | "billing-api",
  number: number,
  title: string,
  sessionId: string,
  extra: Partial<GithubPrDetails>,
): GithubPrDetails {
  const files = extra.files ?? [];
  const projectId = repo === "storefront" ? "p-storefront" : "p-billing";
  return {
    id: `${projectId}:${number}`,
    projectId,
    number,
    title,
    state: "open",
    url: `https://github.com/hearth-co/${repo}/pull/${number}`,
    author: "codefactory-bot",
    headBranch: `codefactory/${sessionId.slice(2)}`,
    baseBranch: "main",
    headSha: "9d3f001",
    checks: checks([
      ["ci / typecheck", "success"],
      ["ci / unit", "success"],
    ]),
    reviewDecision: "none",
    reviews: [],
    mergeable: "mergeable",
    linkedIssues: [],
    commits: [],
    sessionId,
    createdAt: ago(60),
    updatedAt: ago(10),
    mergedAt: null,
    closedAt: null,
    body: "",
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    changedFiles: files.length,
    files,
    ...extra,
  };
}

export const railDemoPrs: GithubPrDetails[] = [
  pr("storefront", 59, "Wishlist button on product cards", "s-wishlist", {
    body: "Adds a heart button to each product card that saves it to the wishlist.",
    commits: [
      { sha: "1a2b3c4", message: "feat(cards): wishlist button" },
      { sha: "9d3f001", message: "test(cards): wishlist button keeps its state" },
    ],
    files: [
      mockPrFile("src/components/ProductCard.tsx", "modified"),
      mockPrFile("src/wishlist/store.ts", "added"),
      mockPrFile("tests/wishlist.spec.ts", "added"),
    ],
  }),
  pr("billing-api", 60, "Coupons on invoices", "s-coupons", {
    commits: [{ sha: "9d3f001", message: "feat(invoices): apply coupons" }],
    files: [mockPrFile("src/invoices/coupons.ts", "added")],
  }),
  pr("billing-api", 61, "Partial refunds", "s-refunds", {
    commits: [{ sha: "9d3f001", message: "feat(refunds): partial amounts" }],
    files: [mockPrFile("src/refunds/partial.ts", "added")],
  }),
];

const AT = ago(45);

/** A `pr` gate's result on a head, with how long it ran. */
export function gateResult(
  head: string,
  name: string,
  command: string,
  status: "passed" | "failed",
  durationMs: number,
  outputTail?: string,
): GateResult {
  return {
    command,
    name,
    kind: "other",
    source: "pr",
    head,
    status,
    exitCode: status === "passed" ? 0 : 1,
    durationMs,
    ...(outputTail ? { outputTail } : {}),
    at: AT,
  };
}

/** Lint, Tests and Build, all passing on the head. */
const green = (head: string) => [
  gateResult(head, "Lint", "pnpm lint", "passed", 6_200),
  gateResult(head, "Tests", "pnpm test", "passed", 41_000),
  gateResult(head, "Build", "pnpm build", "passed", 18_400),
];

/** The demo pull requests' gates, and the review CodeFactory recorded for each. */
export function railDemoGates(
  id: string,
  record: (
    id: string,
    results: GateResult[],
    reviewSessionId: string | null,
  ) => NonNullable<PrGatesResponse["record"]>,
): PrGatesResponse | null {
  const head = "9d3f001";
  const passed = { state: "passed" as const, head, detail: null };
  if (id === "p-storefront:59") return { record: record(id, green(head), null), standing: passed };
  if (id === "p-billing:60") {
    return { record: record(id, green(head), "s-coupons-review"), standing: passed };
  }
  if (id === "p-billing:61") {
    return { record: record(id, green(head), "s-refunds-review"), standing: passed };
  }
  return null;
}
