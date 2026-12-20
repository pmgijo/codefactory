import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

// Factory item LCO-1090: after it stopped, the Assistant started a session of its own to
// "validate the fix in a fresh worktree" on the item's branch. The factory links only an item's
// own builder and reviewer to it, so that session's work could never reach the item. The
// Assistant is now pointed to factory_retry_item, and a retry reuses the earlier builder's work.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable } = factorySteps(() => env);

/** A Jira task in the factory, with its builder started and one turn run. */
async function jiraItemBuilding(): Promise<{ id: string; builder: string }> {
  env = createFactoryEnv({ providers: ["claude"] });
  enable("software_factory");
  const created = env.factory.data.createItem({
    projectId: env.project.id,
    workKey: "jira:LCO-1090",
    title: "Make SLA definitions the source of truth",
    summary: "SLA definitions",
    source: "jira",
    stage: "backlog",
    type: "feature",
    investigation: { kind: "analysis", outcome: "implement", summary: "Missing" },
  } as never);
  await tick();
  const builder = item(created.id).builderSessionId as string;
  env.ranTurn(builder);
  return { id: created.id, builder };
}

describe("a session of the Assistant's own for factory work", () => {
  it("is refused when it names the item's work key, Jira task or branch", async () => {
    const { builder } = await jiraItemBuilding();
    const project = env.project.id;
    const branch = env.repo.get(builder).branch as string;
    expect(env.factory.ownSessionRefusal(project, "jira:LCO-1090", "validate it")).toMatch(
      /factory work.*factory_retry_item/s,
    );
    expect(
      env.factory.ownSessionRefusal(project, "request:sla", "Validate the LCO-1090 fix"),
    ).not.toBeNull();
    expect(
      env.factory.ownSessionRefusal(project, undefined, `The fix is staged on branch ${branch}.`),
    ).not.toBeNull();
    expect(env.factory.ownSessionRefusal(project, "request:docs", "Write the README")).toBeNull();
  });

  it("isn't refused for work whose item is over", async () => {
    const { id } = await jiraItemBuilding();
    env.factory.data.updateItem(id, (i) => ({ ...i, stage: "merged" }));
    expect(env.factory.ownSessionRefusal(env.project.id, "jira:LCO-1090", "follow up")).toBeNull();
  });
});

describe("Retry of an item with no pull request", () => {
  it("points the fresh builder to the earlier builder's branch and worktree", async () => {
    const { id, builder } = await jiraItemBuilding();
    const earlier = env.repo.get(builder);
    env.factory.data.updateItem(id, (i) => ({
      ...i,
      stage: "failed",
      reason: "Stopped by the Assistant",
    }));
    env.factory.retry(env.project.id, id, "rebuild");
    await tick();
    const fresh = item(id).builderSessionId;
    expect(fresh).not.toBe(builder);
    const brief = env.starts.at(-1)?.input?.text ?? "";
    expect(brief).toContain(`**Earlier attempt**`);
    expect(brief).toContain(`branch \`${earlier.branch}\``);
    expect(brief).toContain(`\`${earlier.worktreePath}\``);
  });

  it("says nothing of an earlier builder that never ran a turn", async () => {
    env = createFactoryEnv({ providers: ["claude"] });
    enable("software_factory");
    const created = env.factory.data.createItem({
      projectId: env.project.id,
      workKey: "issue:9",
      title: "Add a counter",
      summary: "Count",
      source: "issue",
      stage: "backlog",
      type: "feature",
      investigation: { kind: "analysis", outcome: "implement", summary: "Missing" },
    } as never);
    await tick();
    env.factory.data.updateItem(created.id, (i) => ({ ...i, stage: "failed", reason: "x" }));
    env.factory.retry(env.project.id, created.id, "rebuild");
    await tick();
    expect(env.starts.at(-1)?.input?.text ?? "").not.toContain("Earlier attempt");
  });
});
