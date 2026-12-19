import {
  type FactoryItem,
  HOLDOUT_DIR,
  holdoutProblem,
  ReviewVerdict,
  type ReviewVerdictInit,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { holdoutReReview, holdoutReviewBlock } from "../src/services/factory/prompts-holdout";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { NO_QUESTIONS } from "./support/interview";

/**
 * Holdout checks (`factory-holdout.ts`, `docs/software-factory.md`): the reviewer writes and runs
 * acceptance tests of its own; CodeFactory keeps them from the author, refuses an approval over a
 * failed one, tells the author only which criterion failed, and hands the tests to every later
 * review. Off (the default), reviews are as before.
 */

const TEST_CODE = "it('exports a header row', () => { expect(csv()).toMatch(/^id,name/) })";

const base: ReviewVerdictInit = {
  verdict: "approve",
  summary: "Meets the criteria",
  criteria: [{ criterion: "Export downloads a CSV", met: true }],
  vision: { aligned: true },
  tests: { adequate: true },
  security: { concerns: [] },
};

const holdout = (passed: boolean | null, note = "Clicked Export and read the file") => ({
  results: [{ criterion: 1, passed, note }],
  files: [{ path: "export.test.ts", content: TEST_CODE }],
  command: `pnpm vitest run ${HOLDOUT_DIR}`,
});

let env: FactoryEnv;
afterEach(async () => {
  await env?.close();
});

const enable = (holdoutChecks: boolean) =>
  env.factory.setMode(env.project.id, {
    mode: "software_factory",
    limits: env.project.factoryLimits,
    tuning: { holdoutChecks },
  });
const tick = () => env.factory.tick(env.project.id);
const item = (id: string) => env.factory.data.item(id) as FactoryItem;
const byIssue = (n: number) =>
  env.factory.data.items(env.project.id).find((i) => i.issue?.number === n) as FactoryItem;

/** A feature PR in verification with its independent reviewer at work. */
async function reviewing(): Promise<string> {
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title: "Add CSV export",
    author: "codefactory",
    labels: ["enhancement"],
  });
  await tick();
  const id = byIssue(issue.number).id;
  const builder = env.repo.get(item(id).builderSessionId as string);
  await env.factory.submitAnalysis(builder, {
    decision: "implement",
    interview: NO_QUESTIONS,
    summary: "Not there yet",
    spec: "An Export button that downloads CSV",
    acceptanceCriteria: ["Export downloads a CSV"],
  });
  env.gh.openPr({ sessionId: builder.id, title: item(id).title, files: ["src/export.ts"] });
  await env.setStatus(builder.id, "idle");
  await tick();
  expect(item(id).stage).toBe("verifying");
  return id;
}

/** The brief of the item's reviewer; fails the test when no reviewer was started. */
function reviewerBrief(id: string): string {
  const start = env.starts.find(
    (s) => s.workKey?.startsWith("factory:review:") && s.purpose?.includes(item(id).title),
  );
  expect(start, "a reviewer was started").toBeDefined();
  return start?.input?.text ?? "";
}

describe("holdout checks", () => {
  it("are off by default: no instructions, and verdicts without results are recorded", async () => {
    env = createFactoryEnv();
    await enable(false);
    const id = await reviewing();
    expect(reviewerBrief(id)).not.toContain("Holdout checks");
    const reviewer = env.repo.get(item(id).reviewerSessionId as string);
    await env.factory.submitReview(reviewer, ReviewVerdict.parse(base));
    expect(item(id).review?.verdict).toBe("approve");
    expect(item(id).holdout).toBeUndefined();
  });

  it("brief the reviewer and refuse a verdict without results, or an approval over a failure", async () => {
    env = createFactoryEnv();
    await enable(true);
    const id = await reviewing();
    expect(reviewerBrief(id)).toContain("**Holdout checks** are on");
    expect(reviewerBrief(id)).toContain(HOLDOUT_DIR);
    const reviewer = env.repo.get(item(id).reviewerSessionId as string);
    expect(() => env.factory.submitReview(reviewer, ReviewVerdict.parse(base))).toThrow(
      /Holdout checks are on/,
    );
    expect(() =>
      env.factory.submitReview(reviewer, ReviewVerdict.parse({ ...base, holdout: holdout(false) })),
    ).toThrow(/can't have failed holdout checks/);
    expect(item(id).review).toBeNull();
  });

  it("keep the tests from the author, and tell it only which criterion failed", async () => {
    env = createFactoryEnv();
    await enable(true);
    const id = await reviewing();
    const reviewer = env.repo.get(item(id).reviewerSessionId as string);
    await env.factory.submitReview(
      reviewer,
      ReviewVerdict.parse({
        ...base,
        verdict: "request_changes",
        summary: "The export has no header row",
        holdout: holdout(false, "The file has no header row"),
      }),
    );
    // Kept on the item, out of the stored verdict.
    expect(item(id).holdout).toMatchObject({
      files: [{ path: "export.test.ts", content: TEST_CODE }],
      command: `pnpm vitest run ${HOLDOUT_DIR}`,
    });
    expect(item(id).review?.holdout).toEqual({
      results: [{ criterion: 1, passed: false, note: "The file has no header row" }],
      files: [],
      command: `pnpm vitest run ${HOLDOUT_DIR}`,
    });
    // The revise round names the criterion and what was seen, never the test.
    await tick();
    const builder = item(id).builderSessionId as string;
    const revise = env.messages.filter((m) => m.sessionId === builder).at(-1)?.text ?? "";
    expect(revise).toContain(
      "Holdout check failed for criterion 1 (Export downloads a CSV): The file has no header row",
    );
    expect(revise).not.toContain(TEST_CODE);
    expect(revise).not.toContain("export.test.ts");
  });

  it("refuse an approval that leaves a criterion untested without a reason", () => {
    const parsed = ReviewVerdict.parse({ ...base, holdout: holdout(null, "") });
    expect(holdoutProblem(parsed, 1)).toMatch(/couldn't be tested/);
    expect(holdoutProblem(ReviewVerdict.parse({ ...base, holdout: holdout(null) }), 1)).toBeNull();
  });
});

describe("holdout tests kept for later reviews", () => {
  const kept = {
    holdout: {
      files: [{ path: "export.test.ts", content: TEST_CODE }],
      command: "pnpm vitest run .codefactory-holdout",
      updatedAt: "2026-12-19T10:00:00.000Z",
    },
  } as unknown as FactoryItem;

  it("go back to a fresh reviewer and with every re-review", () => {
    const block = holdoutReviewBlock(kept);
    expect(block).toContain('<holdout-file path="export.test.ts">');
    expect(block).toContain(TEST_CODE);
    expect(holdoutReReview(kept)).toContain(TEST_CODE);
    expect(holdoutReReview({} as FactoryItem)).toContain("write and run your own acceptance tests");
  });
});
