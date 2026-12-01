import {
  type FactoryItem,
  FactoryPlanSubmission,
  type FactoryPlanSubmissionInit,
  planHeld,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { workInFlight } from "../src/services/factory/drain";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";
import type { FakePr } from "./support/fake-factory-github";
import { NO_QUESTIONS } from "./support/interview";

/** A plan revised while it is built (§10.1 Plan revisions). */

let env: FactoryEnv;
afterEach(() => env?.close());
const steps = factorySteps(() => env);
const { item, tick, review, lastMessageTo } = steps;

const part = (title: string, criteria: string[]) => ({
  title,
  summary: `${title}, built`,
  criteria,
  proof: criteria.map((criterion) => ({ criterion, how: `a test of ${criterion}` })),
});

const THREE: FactoryPlanSubmissionInit = {
  parts: [part("Writer", ["C2"]), part("Rights", ["C3"]), part("Download", ["C1"])],
};
const REVISED: FactoryPlanSubmissionInit = {
  parts: [part("Roles table", ["C3"]), part("Download button", ["C1"])],
};

type Mode = "software_factory" | "dark_factory";
const builderOf = (id: string) => item(id).builderSessionId as string;
const reviewerOf = (id: string) => item(id).reviewerSessionId as string;

const submit = async (id: string, plan: FactoryPlanSubmissionInit) => {
  const res = await env.factory.submitPlan(
    env.repo.get(builderOf(id)),
    FactoryPlanSubmission.parse(plan),
  );
  await env.setStatus(builderOf(id), "idle");
  return res;
};

async function approve(id: string) {
  review(id, { ...APPROVE, criteria: [] });
  await env.setStatus(reviewerOf(id), "idle");
  await tick();
}

/** A three-part feature with P1 approved and P2 sent to its builder, which pushed some of it. */
async function atP2(mode: Mode): Promise<{ id: string; pr: FakePr; p1: string }> {
  env = createFactoryEnv();
  steps.enable(mode, { tuning: { specApproval: mode === "software_factory" } });
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title: "Export invoices as CSV",
    author: "codefactory",
    labels: ["enhancement"],
  });
  await tick();
  const id = (
    env.factory.data
      .items(env.project.id)
      .find((i) => i.issue?.number === issue.number) as FactoryItem
  ).id;
  await env.factory.submitAnalysis(env.repo.get(builderOf(id)), {
    decision: "plan",
    summary: "Large",
    spec: "Export",
    acceptanceCriteria: ["A CSV downloads", "Columns match", "Only exporters get it"],
    interview: NO_QUESTIONS,
  });
  await submit(id, THREE);
  if (mode === "software_factory") {
    await env.factory.decideSpec(env.project.id, id, { decision: "approve" });
    await tick();
  }
  const pr = env.gh.openPr({
    sessionId: builderOf(id),
    title: "Export",
    files: ["src/csv.ts", "test/csv.test.ts"],
    checks: "pending",
    draft: true,
  });
  await env.setStatus(builderOf(id), "idle");
  await tick();
  const p1 = pr.headSha as string;
  await approve(id);
  await tick();
  expect(item(id).plan?.parts[1]?.sentAt).not.toBeNull();
  // The builder pushes part of P2, then finds it can't be built as planned.
  env.gh.push(pr, "h2-partial", ["src/rights.ts"], "pending");
  return { id, pr, p1 };
}

/** The part's builder finishes its turn `blocked`. */
async function finishBlocked(
  id: string,
  reason = "There is no roles table to check rights against",
) {
  // Just after the part was sent (the clock may not have moved since).
  const sent = Date.parse(item(id).plan?.parts[item(id).plan?.current ?? 0]?.sentAt ?? "") || 0;
  const at = new Date(Math.max(Date.now(), sent + 1)).toISOString();
  env.repo.update(builderOf(id), (s) => ({
    ...s,
    result: { outcome: "blocked", summary: reason, at },
  }));
  await env.setStatus(builderOf(id), "idle");
  await tick();
}

describe("a part that can't be built as planned", () => {
  it("waits as Plan needs revising, holding no agent or room, and isn't sent again", async () => {
    const { id } = await atP2("software_factory");
    const before = env.messages.filter((m) => m.sessionId === builderOf(id)).length;
    await finishBlocked(id);
    expect(item(id).plan?.blocked).toMatchObject({ part: "P2", reason: /no roles table/ });
    expect(item(id).stage).toBe("building");
    expect(item(id).note).toBe("Plan needs revising: P2 can't be built as planned");
    expect(planHeld(item(id))).toBe(true);
    expect(workInFlight(env.factory.ctx, env.project.id).map((i) => i.id)).not.toContain(id);
    expect(env.inbox.find(`inbox:factory-plan-revision:${id}`)).toMatchObject({
      status: "open",
      kind: "plan_revision",
      notify: "needs_you",
    });
    await tick();
    await tick();
    expect(item(id).plan?.parts[1]?.sends).toBe(1);
    expect(env.messages.filter((m) => m.sessionId === builderOf(id))).toHaveLength(before);
  });

  it("is revised on request; the approved revision's first part is reviewed from the last approved head", async () => {
    const { id, pr, p1 } = await atP2("software_factory");
    await finishBlocked(id);
    env.factory.requestPlanRevision(env.project.id, id, { note: "Add the roles table first" });
    expect(env.inbox.find(`inbox:factory-plan-revision:${id}`)?.status).not.toBe("open");
    await tick();
    expect(lastMessageTo(builderOf(id))).toMatch(
      /\*\*Revise plan\*\*[\s\S]*Why: P2 can't be built as planned[\s\S]*Add the roles table first[\s\S]*Approved, and kept as they are: P1 \(Writer, C2\)[\s\S]*To replace: P2 \(Rights\); P3 \(Download\)/,
    );
    // Code refuses a revision that leaves a criterion out.
    await expect(
      env.factory.submitPlan(
        env.repo.get(builderOf(id)),
        FactoryPlanSubmission.parse({ parts: [part("Download", ["C1"])] }),
      ),
    ).rejects.toThrow(/No part owns `C3`/);
    const res = await submit(id, REVISED);
    expect(res.next).toMatch(/waits before it is built/);
    expect(item(id).plan).toMatchObject({
      phase: "proposed",
      current: 1,
      blocked: null,
      revising: null,
    });
    expect(item(id).plan?.parts.map((p) => [p.id, p.state])).toEqual([
      ["P1", "approved"],
      ["P4", "next"],
      ["P5", "next"],
    ]);
    expect(item(id).plan?.revisions).toEqual([
      expect.objectContaining({ by: "user", fromPart: "P2", replaced: ["Rights", "Download"] }),
    ]);
    expect(item(id).specApproval?.state).toBe("pending");
    await env.factory.decideSpec(env.project.id, id, { decision: "approve" });
    await tick();
    expect(lastMessageTo(builderOf(id))).toMatch(/\*\*Part 2 of 3\*\*[\s\S]*P4: Roles table/);
    // The new part's review covers what the blocked part pushed: its range starts at P1's head.
    env.gh.push(pr, "h4", ["src/roles.ts"], "pending");
    await env.setStatus(builderOf(id), "idle");
    await tick();
    expect(item(id).plan?.parts[1]).toMatchObject({ state: "review", baseHead: p1 });
    expect(lastMessageTo(reviewerOf(id))).toContain(`git log --no-merges ${p1}..HEAD`);
  });

  it("is revised once by a dark factory, flagged; a second blocked part waits for a person", async () => {
    const { id } = await atP2("dark_factory");
    await finishBlocked(id);
    expect(item(id).plan?.revising).toMatchObject({ by: "auto" });
    expect(env.inbox.find(`inbox:factory-plan-revision:${id}`)).toMatchObject({ priority: "high" });
    await tick();
    const res = await submit(id, REVISED);
    expect(res.next).toMatch(/\*\*Part 2 of 3\*\*/);
    await finishBlocked(id, "Still no roles");
    expect(item(id).plan?.revising).toBeNull();
    expect(item(id).note).toMatch(/Plan needs revising: P4/);
  });

  it("stops for a person on a request past two revisions", async () => {
    const { id } = await atP2("dark_factory");
    const at = new Date().toISOString();
    const done = { at, by: "user" as const, reason: "x", fromPart: "P2", replaced: [] };
    env.factory.data.updateItem(id, (i) =>
      i.plan ? { ...i, plan: { ...i.plan, revisions: [done, done] } } : i,
    );
    env.factory.requestPlanRevision(env.project.id, id, { note: "Once more" });
    await tick();
    expect(item(id)).toMatchObject({ stage: "failed", failureKind: "stuck" });
    expect(item(id).reason).toMatch(/revised 2 times already/);
  });
});
