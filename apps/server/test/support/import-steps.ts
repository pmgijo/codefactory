import type {
  ContextCheckFinding,
  ContextImport,
  ContextImportDraftInput,
  ContextImportPlan,
  Session,
} from "@codefactory/contracts";
import { IMPORT_URL, type ImportEnv } from "./import-env";

/**
 * What the agents of a site import do, as steps a test calls: the collector saves pages, the
 * planner submits a plan, a writer a draft, a checker its verdict. Each ends its agent's turn
 * and runs the loop once, as the server does when a session goes quiet.
 */

/** Page text long enough to be worth saving. */
export function pageText(subject: string): string {
  const filler = `${subject}. `.repeat(30);
  return `${filler}Transfers above 10,000 need a second approval within 24 hours.`;
}

export const DRAFT: ContextImportDraftInput = {
  title: "Transfer approvals",
  summary: "Transfers above 10,000 need a second approval within 24 hours.",
  keywords: ["transfer", "approval"],
  reviewEveryDays: 90,
  body: "Transfers above 10,000 need a second approval within 24 hours.",
};

export const FINDING: ContextCheckFinding = {
  kind: "invented",
  detail: "The pages give no reason for the limit.",
  quote: "because fraud is common",
};

/** The collector saves `count` pages of the site and ends its turn; the planner starts. */
export async function collect(env: ImportEnv, imp: ContextImport, count = 2): Promise<Session> {
  const collector = env.sessionOf(imp.id, { stage: "collect" });
  for (let i = 1; i <= count; i++) {
    await env.save(collector.id, `${IMPORT_URL}page-${i}`, pageText(`Rule ${i}`), `Rule ${i}`);
  }
  env.endTurn(collector.id);
  await env.imports.tick(imp.id);
  return collector;
}

/** One topic per group of page ids, under `policies/`. */
export function planOf(groups: string[][], skipped: string[] = []): ContextImportPlan {
  return {
    topics: groups.map((pageIds, i) => ({
      title: `Topic ${i + 1}`,
      slug: `policies/topic-${i + 1}`,
      action: "new" as const,
      pageIds,
    })),
    skipped: skipped.map((pageId) => ({ pageId, reason: "Not about code" })),
  };
}

/** The planner submits the plan and ends its turn; writers start. */
export async function plan(
  env: ImportEnv,
  imp: ContextImport,
  submitted: ContextImportPlan,
): Promise<string> {
  const planner = env.sessionOf(imp.id, { stage: "plan" });
  const answer = await env.imports.submitPlan(planner.id, submitted);
  env.endTurn(planner.id);
  await env.imports.tick(imp.id);
  return answer;
}

/** The topic's writer submits a draft and ends its turn; its checker starts (or is told). */
export async function write(
  env: ImportEnv,
  imp: ContextImport,
  topicId: string,
  draft: ContextImportDraftInput = DRAFT,
): Promise<Session> {
  const writer = env.sessionOf(imp.id, { stage: "write", topicId });
  await env.imports.submitDraft(writer.id, draft);
  env.endTurn(writer.id);
  await env.imports.tick(imp.id);
  return writer;
}

/** The topic's checker submits its verdict and ends its turn. */
export async function check(
  env: ImportEnv,
  imp: ContextImport,
  topicId: string,
  verdict: "pass" | "fail",
): Promise<Session> {
  const checker = env.sessionOf(imp.id, { stage: "check", topicId });
  await env.imports.submitCheck(checker.id, {
    verdict,
    findings: verdict === "fail" ? [FINDING] : [],
    note: "Compared every statement with the pages.",
  });
  env.endTurn(checker.id);
  await env.imports.tick(imp.id);
  return checker;
}

/** An import that has collected two pages and planned one topic from both: its writer is at work. */
export async function writing(env: ImportEnv): Promise<ContextImport> {
  const imp = await env.begin();
  await collect(env, imp, 2);
  await plan(env, imp, planOf([["p1", "p2"]]));
  return env.get(imp.id);
}
