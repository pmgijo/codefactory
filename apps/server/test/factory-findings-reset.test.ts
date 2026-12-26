import type { FactoryItem } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * The Security tab's Reset (`docs/security-issues.md`): findings batches with no open pull request
 * and no session at work kept their findings marked "being fixed", or out of the next batch as
 * rejected, settling after a merge or already tried. Reset clears every such batch's findings (and
 * rejects the unfinished ones), so the factory takes them again; batches with an open PR or a
 * session at work keep theirs.
 */

let env: FactoryEnv;
const { item, tick, enable, backlogItem } = factorySteps(() => env);

beforeEach(() => {
  env = createFactoryEnv();
});
afterEach(() => env.close());

describe("the Security tab's Reset", () => {
  it("frees every batch with no open PR and no session at work, merged ones too", async () => {
    await enable();
    // A builder at work, to lend to one of the batches.
    const issue = env.gh.openIssue({ projectId: env.project.id, title: "Busy", author: "x" });
    const busy = backlogItem("Busy", issue.number);
    await tick();
    const atWork = item(busy.id).builderSessionId as string;
    expect(atWork).toBeTruthy();

    const store = env.factory.ctx.store;
    const pr = { number: 9, url: "https://github.com/o/r/pull/9", state: "open" as const };
    const batch = (key: string, over: Partial<FactoryItem>) => {
      const made = store.createItem({ ...item(busy.id), workKey: `sonar:${key}` });
      return store.updateItem(made.id, (i) => ({
        ...i,
        source: "sonar",
        issue: null,
        pr: null,
        builderSessionId: null,
        reviewerSessionId: null,
        findings: [{ source: "sonar", id: key }],
        ...over,
      })).id;
    };
    const waiting = batch("waiting", { stage: "backlog" });
    const stuck = batch("stuck", { stage: "building", builderSessionId: "archived-long-ago" });
    const failed = batch("failed", {
      stage: "failed",
      findings: [
        { source: "sonar", id: "f1" },
        { source: "sonar", id: "f2" },
      ],
    });
    const handedOver = batch("handed-over", { stage: "escalated", pr });
    const working = batch("working", { stage: "verifying", builderSessionId: atWork });
    const merged = batch("merged", { stage: "merged", pr: { ...pr, state: "merged" } });
    const rejected = batch("rejected", { stage: "rejected" });

    expect(await env.factory.releaseFindings(env.project.id)).toEqual({ batches: 5, findings: 6 });
    for (const id of [waiting, stuck, failed]) {
      expect(item(id)).toMatchObject({
        stage: "rejected",
        reason: "Reset from the Security tab: no open pull request or session at work",
      });
    }
    // A merged batch keeps its stage; it, and an earlier rejected one, only let go of findings.
    expect(item(merged).stage).toBe("merged");
    expect(item(rejected).stage).toBe("rejected");
    for (const id of [waiting, stuck, failed, merged, rejected]) {
      expect(item(id)).toMatchObject({ findings: [], findingResults: [] });
    }
    expect(item(handedOver)).toMatchObject({
      stage: "escalated",
      findings: [{ id: "handed-over" }],
    });
    expect(item(working)).toMatchObject({ stage: "verifying", findings: [{ id: "working" }] });
    // The issue's own item holds no findings, so Reset leaves it alone.
    expect(item(busy.id).stage).not.toBe("rejected");
    // Nothing left to free the second time.
    expect(await env.factory.releaseFindings(env.project.id)).toEqual({ batches: 0, findings: 0 });
  });
});
