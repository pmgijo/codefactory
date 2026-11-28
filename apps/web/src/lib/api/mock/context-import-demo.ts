import {
  type ContextDraftCheck,
  type ContextImport,
  ContextImportRequest,
  type ContextImportSpend,
  type ContextImportTopic,
} from "@codefactory/contracts";

/**
 * The site import every mock project shows (§12.7): part-way through, with a topic at each
 * stage, so the import view has something on every column and in the waiting lane.
 */

export const MOCK_IMPORT_ID = "import-demo";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export const mockSpend = (usd: number, turns: number): ContextImportSpend => ({
  usd,
  tokens: Math.round(usd * 90_000),
  turns,
  unpricedTurns: 0,
});

/** What the demo import cost, by stage and topic. */
export const MOCK_IMPORT_SPEND = {
  total: mockSpend(0.83, 14),
  collect: mockSpend(0.21, 4),
  plan: mockSpend(0.09, 1),
  topics: {
    t1: mockSpend(0.14, 2),
    t2: mockSpend(0.22, 4),
    t3: mockSpend(0.11, 2),
    t4: mockSpend(0.06, 1),
  },
};

function check(topicId: string, verdict: "pass" | "fail", round: 0 | 1): ContextDraftCheck {
  const finding = {
    kind: "altered" as const,
    detail: "The page says the last four digits stay visible; the draft says the last two.",
    quote: "mask all but the last two digits",
  };
  return {
    verdict,
    findings: verdict === "fail" ? [finding] : [],
    note: "Compared every rule and value with the source pages.",
    importId: MOCK_IMPORT_ID,
    topicId,
    round,
    checkedAt: minutesAgo(6),
  };
}

function topic(
  id: string,
  title: string,
  slug: string,
  over: Partial<ContextImportTopic>,
): ContextImportTopic {
  return {
    id,
    title,
    slug,
    action: "new",
    pageIds: ["p1"],
    stage: "write",
    run: null,
    writerSessionId: null,
    checkerSessionId: null,
    round: 0,
    attempts: 0,
    check: null,
    reason: null,
    failedStage: null,
    decision: null,
    stageSince: minutesAgo(4),
    ...over,
  };
}

const PAGES = ["Serviceability", "PII handling", "Hardship", "Fees", "Contact"];

export function demoImport(projectId: string): ContextImport {
  const run = (sessionId: string, m: number) => ({ sessionId, turns: 0, since: minutesAgo(m) });
  return {
    id: MOCK_IMPORT_ID,
    projectId,
    host: "policies.example",
    request: ContextImportRequest.parse({ url: "https://policies.example/lending/", maxPages: 8 }),
    provider: "claude",
    state: "working",
    reason: null,
    resumeTo: null,
    run: null,
    collectorSessionId: "import-collector",
    plannerSessionId: "import-planner",
    attempts: { collect: 0, plan: 0 },
    sessionIds: ["import-collector", "import-planner", "import-writer-4", "import-checker-3"],
    pages: PAGES.map((name, i) => ({
      id: `p${i + 1}`,
      url: `https://policies.example/lending/${name.toLowerCase().replace(/\s+/g, "-")}`,
      title: name,
      chars: 4_200 + i * 900,
      hash: `hash-${i + 1}`,
      masked: 0,
      truncated: false,
      savedAt: minutesAgo(30 - i),
    })),
    skipped: [{ pageId: "p5", reason: "A contact page" }],
    topics: [
      topic("t1", "Serviceability standards", "regulatory/responsible-lending/serviceability", {
        stage: "review",
        check: check("t1", "pass", 0),
        stageSince: minutesAgo(6),
      }),
      topic("t2", "PII handling", "security/pii-handling", {
        action: "update",
        pageIds: ["p2"],
        stage: "review",
        round: 1,
        check: check("t2", "fail", 1),
        stageSince: minutesAgo(5),
      }),
      topic("t3", "Hardship arrangements", "regulatory/responsible-lending/hardship", {
        pageIds: ["p3"],
        stage: "check",
        run: run("import-checker-3", 2),
        checkerSessionId: "import-checker-3",
      }),
      topic("t4", "Fees and charges", "regulatory/fees/disclosure", {
        pageIds: ["p4"],
        run: run("import-writer-4", 3),
        writerSessionId: "import-writer-4",
      }),
      topic("t5", "Early repayment", "regulatory/fees/early-repayment", {
        pageIds: ["p4"],
        stage: "failed",
        failedStage: "write",
        reason: "The writer stopped 3 times without submitting a draft",
      }),
    ],
    createdAt: minutesAgo(34),
    updatedAt: minutesAgo(2),
    finishedAt: null,
  };
}
