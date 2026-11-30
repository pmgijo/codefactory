import {
  type FactoryAnalysisReport,
  type FactoryItem,
  FactoryPlanSubmission,
  type FactoryPlanSubmissionInit,
  pipelineStep,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { workInFlight } from "../src/services/factory/drain";
import { unopenedBuilds } from "../src/services/factory/wip";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";
import { NO_QUESTIONS } from "./support/interview";

/** Planned features (§10.1 Plan, Parts and Accept): a large feature built in checked parts. */

let env: FactoryEnv;
afterEach(() => env?.close());
const steps = factorySteps(() => env);
const { item, tick, review, lastMessageTo } = steps;

const CRITERIA = ["A CSV downloads", "Columns match the table"];

const ANALYSIS: FactoryAnalysisReport = {
  decision: "plan",
  summary: "Too large for one go",
  spec: "An export in two steps",
  acceptanceCriteria: CRITERIA,
  interview: NO_QUESTIONS,
};

const part = (title: string, criteria: string[]) => ({
  title,
  summary: `${title}, built`,
  criteria,
  proof: criteria.map((criterion) => ({ criterion, how: `a test of ${criterion}` })),
});

const TWO_PARTS: FactoryPlanSubmissionInit = {
  parts: [part("CSV writer", ["C2"]), part("Download button", ["C1"])],
};

type Mode = "software_factory" | "dark_factory";

function setUp(mode: Mode = "dark_factory", tuning: object = {}) {
  env = createFactoryEnv();
  steps.enable(mode, { tuning: { specApproval: mode === "software_factory", ...tuning } });
}

const builderOf = (id: string) => env.repo.get(item(id).builderSessionId as string);
const reviewerOf = (id: string) => item(id).reviewerSessionId as string;
const byIssue = (n: number) =>
  env.factory.data.items(env.project.id).find((i) => i.issue?.number === n) as FactoryItem;

/** A feature with its builder at work on it. */
async function feature(title = "Export invoices as CSV"): Promise<string> {
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title,
    author: "codefactory",
    labels: ["enhancement"],
  });
  await tick();
  return byIssue(issue.number).id;
}

async function analyze(id: string, report: FactoryAnalysisReport = ANALYSIS) {
  return env.factory.submitAnalysis(builderOf(id), report);
}

async function submitPlan(id: string, plan: FactoryPlanSubmissionInit = TWO_PARTS) {
  const res = await env.factory.submitPlan(builderOf(id), FactoryPlanSubmission.parse(plan));
  await env.setStatus(builderOf(id).id, "idle");
  return res;
}

/** A planned feature whose Part 1 was sent (dark factory: no approval). */
async function planned(): Promise<string> {
  const id = await feature();
  await analyze(id);
  const res = await submitPlan(id);
  expect(res.next).toMatch(/\*\*Part 1 of 2\*\*/);
  return id;
}

/** The builder pushes Part 1 as a draft PR and ends its turn; the PR is verified. */
async function pushFirst(id: string, checks: FakePr["checks"] = "pending"): Promise<FakePr> {
  const pr = env.gh.openPr({
    sessionId: item(id).builderSessionId,
    title: item(id).title,
    files: ["src/csv.ts", "test/csv.test.ts"],
    checks,
    draft: true,
  });
  await env.setStatus(item(id).builderSessionId as string, "idle");
  await tick();
  return pr;
}

/** The builder pushes the current part to the PR and ends its turn. */
async function pushPart(id: string, pr: FakePr, sha: string) {
  env.gh.push(pr, sha, [`src/${sha}.ts`], "pending");
  await env.setStatus(item(id).builderSessionId as string, "idle");
  await tick();
}

/** The reviewer approves (its verdict covers the head it was asked about), then a tick. */
async function approve(id: string) {
  review(id, { ...APPROVE, criteria: [] });
  await env.setStatus(reviewerOf(id), "idle");
  await tick();
}

describe("the plan", () => {
  it("follows an analysis that decided `plan`, and is validated before anything is recorded", async () => {
    setUp();
    const id = await feature();
    const res = await analyze(id);
    expect(res.next).toMatch(/\*\*Plan\*\*/);
    expect(res.next).toContain("C1. A CSV downloads");
    expect(item(id)).toMatchObject({ plan: null, investigation: { outcome: "plan" } });
    expect(pipelineStep(item(id))).toBe("plan");
    await expect(
      env.factory.submitPlan(
        builderOf(id),
        FactoryPlanSubmission.parse({ parts: [part("Everything", ["C1", "C2"])] }),
      ),
    ).rejects.toMatchObject({ code: "plan_invalid" });
    await expect(
      env.factory.submitPlan(
        builderOf(id),
        FactoryPlanSubmission.parse({ parts: [part("Writer", ["C2"]), part("Nothing", [])] }),
      ),
    ).rejects.toThrow(/owns no criterion[\s\S]*No part owns `C1`/);
    expect(item(id).plan).toBeNull();
  });

  it("is approved at once in a dark factory: Part 1 is the answer", async () => {
    setUp();
    const id = await planned();
    expect(item(id).plan).toMatchObject({ phase: "building", current: 0 });
    expect(item(id).plan?.parts[0]).toMatchObject({ id: "P1", state: "building", sends: 1 });
    expect(pipelineStep(item(id))).toBe("implement");
    // Its pull request opens as a draft until Accept.
    expect(env.factory.pullRequestDraft(builderOf(id).id)).toBe(true);
    expect(env.gh.comments.at(-1)?.body).toMatch(/planned in 2 parts[\s\S]*Next: Part 1/);
  });

  it("waits with its spec for a person's approval, holding no room, then sends Part 1", async () => {
    setUp("software_factory");
    const id = await feature();
    await analyze(id);
    const res = await submitPlan(id);
    expect(res.next).toMatch(/waits before it is built/);
    expect(item(id).specApproval?.state).toBe("pending");
    expect(item(id).plan?.phase).toBe("proposed");
    expect(pipelineStep(item(id))).toBe("plan");
    expect(env.inbox.find(`inbox:factory-spec:${id}`)?.body).toMatch(
      /C1\. A CSV downloads[\s\S]*Plan \(2 parts\):\n1\. \*\*CSV writer\*\* \(C2\)/,
    );
    expect(unopenedBuilds(env.factory.ctx, env.project.id)).toBe(0);
    expect(() => env.factory.assertMayOpenPr(builderOf(id).id)).toThrow(/approval/);
    await tick();
    expect(item(id).plan?.phase).toBe("proposed");
    await env.factory.decideSpec(env.project.id, id, { decision: "approve" });
    await tick();
    expect(item(id).plan).toMatchObject({ phase: "building", current: 0 });
    expect(lastMessageTo(builderOf(id).id)).toMatch(/\*\*Part 1 of 2\*\*[\s\S]*CSV writer/);
  });

  it("is refused for a mechanical feature, which is built in one go", async () => {
    setUp();
    const issue = env.gh.openIssue({
      projectId: env.project.id,
      title: "Rename the export module",
      author: "codefactory",
      labels: ["enhancement", "codefactory-mechanical"],
    });
    await tick();
    const id = byIssue(issue.number).id;
    await expect(analyze(id, { ...ANALYSIS, interview: undefined })).rejects.toMatchObject({
      code: "mechanical_no_plan",
    });
    // Even with an analysis on record, no plan is taken.
    env.factory.data.updateItem(id, (i) => ({
      ...i,
      investigation: {
        kind: "analysis",
        outcome: "plan",
        summary: "x",
        details: null,
        testPath: null,
        at: new Date().toISOString(),
      },
    }));
    await expect(
      env.factory.submitPlan(builderOf(id), FactoryPlanSubmission.parse(TWO_PARTS)),
    ).rejects.toMatchObject({ code: "mechanical_no_plan" });
  });
});

describe("parts on one branch", () => {
  it("reviews each part without waiting for CI, then sends the next part with fresh rounds", async () => {
    setUp();
    const id = await planned();
    const pr = await pushFirst(id);
    expect(item(id).stage).toBe("verifying");
    expect(item(id).plan?.parts[0]?.state).toBe("review");
    // CI is still running, and the reviewer is already on Part 1.
    expect(item(id).reviewerSessionId).not.toBeNull();
    const brief = env.starts.at(-1)?.input?.text ?? "";
    expect(brief).toMatch(/Review \*\*only part 1\*\*[\s\S]*It is the first part/);
    expect(item(id).checks.find((c) => c.name === "ci")).toMatchObject({
      state: "pending",
      detail: "Checked on the final head, after the last part",
    });
    const head = pr.headSha as string;
    await approve(id);
    expect(item(id)).toMatchObject({ stage: "building", attempts: 0, review: null });
    expect(item(id).plan).toMatchObject({ current: 1 });
    expect(item(id).plan?.parts[0]).toMatchObject({ state: "approved", approvedHead: head });
    expect(item(id).plan?.parts[1]).toMatchObject({ state: "building", baseHead: head });
    // Brought up to date with the default branch at the boundary, with no agent.
    expect(env.gh.updates).toEqual([{ number: pr.ref.number, expectedHeadSha: head }]);
    await tick();
    expect(lastMessageTo(builderOf(id).id)).toMatch(/\*\*Part 2 of 2\*\*[\s\S]*git pull/);
    expect(item(id).plan?.parts[1]?.sentAt).not.toBeNull();
    // Part 2: the reviewer is asked about the commits since Part 1's approved head.
    await pushPart(id, pr, "h2");
    expect(item(id).stage).toBe("verifying");
    expect(lastMessageTo(reviewerOf(id))).toMatch(
      new RegExp(`pushed \\*\\*part 2 of 2\\*\\*[\\s\\S]*git log --no-merges ${head}\\.\\.HEAD`),
    );
  });

  it("holds each part to the size limit by itself, not only the whole pull request", async () => {
    setUp("dark_factory", { maxChangedLines: 100 });
    const id = await feature();
    await analyze(id);
    await submitPlan(id, {
      parts: [part("Writer", ["C2"]), part("Button", ["C1"]), part("Polish", ["C1"])],
    });
    await env.setStatus(builderOf(id).id, "idle");
    const pr = await pushFirst(id);
    await approve(id);
    await tick();
    await pushPart(id, pr, "h2");
    expect(env.gh.partCompares.at(-1)).toMatch(/\.\.\.h2$/);
    await approve(id);
    await tick();
    // P3 alone changes 150 lines; the PR as a whole (22 lines) is far under 3 × 100.
    env.gh.partLines.set("h2...h3", [{ path: "src/polish.ts", lines: 150 }]);
    await pushPart(id, pr, "h3");
    expect(item(id).stage).toBe("failed");
    expect(item(id).checks.find((c) => c.name === "size")?.detail).toMatch(
      /^P3 alone: 150 lines in 1 files since h2, over the limit of 100 lines per part/,
    );
    expect(item(id).plan?.current).toBe(2);
  });

  it("counts revise rounds per part", async () => {
    setUp("dark_factory", { maxFixAttempts: 1 });
    const id = await planned();
    const pr = await pushFirst(id);
    review(id, { ...APPROVE, verdict: "request_changes", summary: "Columns are off" });
    await tick();
    expect(item(id)).toMatchObject({ stage: "building", attempts: 1 });
    await pushPart(id, pr, "h1b");
    expect(lastMessageTo(reviewerOf(id))).toMatch(/revised \*\*part 1 of 2\*\*/);
    await approve(id);
    expect(item(id).plan?.parts[0]?.rounds).toBe(1);
    expect(item(id).attempts).toBe(0);
    await tick();
    await pushPart(id, pr, "h2");
    // Part 2 has its own round, though Part 1 used the only one.
    review(id, { ...APPROVE, verdict: "request_changes", summary: "No button yet" });
    await tick();
    expect(item(id)).toMatchObject({ stage: "building", attempts: 1 });
    expect(item(id).plan?.current).toBe(1);
  });

  it("sends a part again when nothing of it was pushed", async () => {
    setUp();
    const id = await planned();
    const pr = await pushFirst(id);
    await approve(id);
    await tick();
    // The builder ends its turn without pushing: the update-branch head is no push of its own.
    await env.setStatus(item(id).builderSessionId as string, "idle");
    await tick();
    expect(item(id).stage).toBe("building");
    expect(item(id).note).toMatch(/Nothing pushed for P2 yet/);
    await tick();
    expect(item(id).plan?.parts[1]?.sends).toBe(2);
    expect(pr.headSha).toMatch(/-up1$/);
  });

  it("resumes at the current part with an integrator when the builder is gone", async () => {
    setUp();
    const id = await planned();
    await pushFirst(id);
    await approve(id);
    const gone = item(id).builderSessionId as string;
    await env.factory.data.updateItem(id, (i) => ({ ...i, builderSessionId: null }));
    await tick();
    expect(item(id).builderSessionId).not.toBe(gone);
    expect(env.starts.at(-1)?.input?.text).toMatch(/\*\*Integrate\*\*[\s\S]*\*\*Part 2 of 2\*\*/);
    expect(item(id).plan?.parts[1]?.sentAt).not.toBeNull();
  });

  it("stops at a part boundary while draining", async () => {
    setUp();
    const id = await planned();
    await pushFirst(id);
    await approve(id);
    // At the boundary it isn't in flight: the drain doesn't wait for the rest of the feature.
    expect(workInFlight(env.factory.ctx, env.project.id).map((i) => i.id)).not.toContain(id);
    const res = await env.factory.setKillSwitch(env.project.id, true, { mode: "drain" });
    expect(res.inFlight).toBe(0);
    await tick();
    expect(item(id).plan?.parts[1]?.sentAt).toBeNull();
  });
});

describe("stops and resuming", () => {
  it("is never rebuilt from scratch once a part is approved: it stops as stuck", async () => {
    setUp();
    const id = await planned();
    const pr = await pushFirst(id);
    await approve(id);
    await tick();
    await pushPart(id, pr, "h2");
    pr.mergeable = "conflicting";
    await tick();
    await steps.keepConflicting(id);
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck", rebuiltFrom: null });
    expect(item(id).plan?.parts[0]?.state).toBe("approved");
    expect(env.gh.closed).toEqual([]);
  });

  it("resumes a retried feature at the part it stopped at, with fresh rounds", async () => {
    setUp("dark_factory", { maxFixAttempts: 0 });
    const id = await planned();
    const pr = await pushFirst(id);
    await approve(id);
    await tick();
    await pushPart(id, pr, "h2");
    review(id, { ...APPROVE, verdict: "request_changes", summary: "No button" });
    await tick();
    expect(item(id).stage).toBe("failed");
    expect(item(id).plan?.current).toBe(1);
    env.factory.retry(env.project.id, id);
    expect(item(id)).toMatchObject({ stage: "verifying", attempts: 0 });
    expect(item(id).plan).toMatchObject({ phase: "building", current: 1 });
    expect(item(id).plan?.parts[0]?.state).toBe("approved");
    await tick();
    // A fresh reviewer gets the part's scope in its brief.
    expect(env.starts.at(-1)?.input?.text).toMatch(/Review \*\*only part 2\*\*/);
  });
});

describe("one planned feature in flight", () => {
  it("holds a second plan at Plan, holding no room, until the first one finishes", async () => {
    setUp();
    const first = await planned();
    const second = await feature("Import invoices from CSV");
    await analyze(second);
    const res = await submitPlan(second);
    expect(res.next).toMatch(/waits before it is built/);
    expect(item(second).note).toMatch(/waits for #\d+, the planned feature in flight/);
    expect(unopenedBuilds(env.factory.ctx, env.project.id)).toBe(1);
    await tick();
    expect(item(second).plan?.phase).toBe("proposed");
    env.factory.data.updateItem(first, (i) => ({ ...i, stage: "merged" }));
    await tick();
    expect(item(second).plan?.phase).toBe("building");
    expect(lastMessageTo(builderOf(second).id)).toMatch(/\*\*Part 1 of 2\*\*/);
  });
});

/** A planned feature with every part approved, at Accept. */
async function atAccept(): Promise<{ id: string; pr: FakePr }> {
  const id = await planned();
  const pr = await pushFirst(id);
  await approve(id);
  await tick();
  await pushPart(id, pr, "h2");
  await approve(id);
  expect(item(id).plan?.phase).toBe("accept");
  expect(pipelineStep(item(id))).toBe("accept");
  await tick();
  expect(lastMessageTo(reviewerOf(id))).toMatch(/\*\*Accept\*\*[\s\S]*C1\. A CSV downloads/);
  return { id, pr };
}

const verdicts = (v: Record<string, "met" | "not_met" | "unverifiable">) => ({
  summary: "Checked the whole change",
  criteria: Object.entries(v).map(([id, verdict]) => ({
    id,
    verdict,
    evidence: `pnpm test ${id}`,
  })),
});

const accept = (id: string, v: Record<string, "met" | "not_met" | "unverifiable">) =>
  env.factory.submitAcceptance(env.repo.get(reviewerOf(id)), verdicts(v));

describe("Accept", () => {
  it("refuses a verdict that leaves a criterion out, then marks the PR ready and merges", async () => {
    setUp();
    const { id, pr } = await atAccept();
    expect(() => accept(id, { C1: "met" })).toThrow(/`C2` has no verdict/);
    expect(item(id).plan?.accept?.submittedAt).toBeNull();
    expect(accept(id, { C1: "met", C2: "met" }).recorded).toBe(true);
    await tick();
    expect(item(id).plan).toMatchObject({ phase: "done", accept: { state: "passed" } });
    expect(env.gh.readied).toEqual([pr.ref.number]);
    // Now CI on the final head decides, as for any pull request.
    expect(item(id).checks.find((c) => c.name === "ci")?.state).toBe("pending");
    pr.checks = "success";
    await tick();
    await tick();
    expect(item(id).stage).toMatch(/watching|merged/);
    expect(item(id).spotCheck?.reason).toBe("large_change");
  });

  it("adds a fix part for a criterion not met, and stops after two rounds", async () => {
    setUp();
    const { id, pr } = await atAccept();
    accept(id, { C1: "not_met", C2: "met" });
    await tick();
    expect(item(id)).toMatchObject({
      stage: "building",
      plan: { phase: "building", current: 2, fixRounds: 1 },
    });
    expect(item(id).plan?.parts[2]).toMatchObject({ id: "P3", kind: "fix", criteria: ["C1"] });
    await tick();
    expect(lastMessageTo(builderOf(id).id)).toMatch(/\*\*Part 3 of 3\*\* \(a fix part/);
    await pushPart(id, pr, "h3");
    await approve(id);
    await tick();
    accept(id, { C1: "not_met", C2: "met" });
    await tick();
    expect(item(id).plan?.fixRounds).toBe(2);
    await tick();
    await pushPart(id, pr, "h4");
    await approve(id);
    await tick();
    accept(id, { C1: "not_met", C2: "met" });
    await tick();
    expect(item(id).stage).toBe("failed");
    expect(item(id).reason).toMatch(/C1 still not met after 2 rounds of fix parts/);
  });

  it("waits for a person on an unverifiable criterion in a software factory", async () => {
    setUp("software_factory");
    const id = await feature();
    await analyze(id);
    await submitPlan(id);
    await env.factory.decideSpec(env.project.id, id, { decision: "approve" });
    await tick();
    const pr = await pushFirst(id);
    await approve(id);
    await tick();
    await pushPart(id, pr, "h2");
    await approve(id);
    await tick();
    accept(id, { C1: "met", C2: "unverifiable" });
    await tick();
    expect(item(id).plan?.accept?.state).toBe("waiting");
    expect(env.inbox.find(`inbox:factory-accept:${id}`)).toMatchObject({
      status: "open",
      kind: "acceptance",
    });
    await tick();
    expect(item(id).plan?.phase).toBe("accept");
    await env.factory.decideAcceptance(env.project.id, id, { decision: "confirm" });
    await tick();
    expect(item(id).plan).toMatchObject({ phase: "done", accept: { state: "passed" } });
    expect(env.inbox.find(`inbox:factory-accept:${id}`)?.status).not.toBe("open");
  });

  it("flags an unverifiable criterion and goes on in a dark factory", async () => {
    setUp();
    const { id } = await atAccept();
    accept(id, { C1: "met", C2: "unverifiable" });
    await tick();
    expect(item(id).plan).toMatchObject({ phase: "done", accept: { state: "flagged" } });
    expect(env.inbox.find(`inbox:factory-accept:${id}`)).toMatchObject({
      priority: "high",
      notify: "needs_you",
    });
  });
});
