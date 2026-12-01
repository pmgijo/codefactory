import type { FactoryLoop, JiraTask, Project } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyPending } from "../src/services/factory/intake";
import {
  intakeJiraTasks,
  jiraTypeLabels,
  labelledForFactory,
} from "../src/services/factory/intake-jira";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * The software factory taking work from Jira (`docs/jira-issue-source.md` §5): a linked project's
 * synced tasks labelled `codefactory` become items, admitted (a person merges the result), with
 * the task's description as their summary and no GitHub issue made for them.
 */

const task = (key: string, over: Partial<JiraTask> = {}): JiraTask => ({
  projectId: "p",
  key,
  summary: `Task ${key}`,
  status: "To Do",
  statusCategory: "todo",
  type: "Bug",
  priority: null,
  assignee: null,
  reporter: "Grace Hopper",
  labels: ["codefactory"],
  description: `What ${key} is about`,
  url: `https://acme.atlassian.net/browse/${key}`,
  updatedAt: null,
  ...over,
});

let env: FactoryEnv;
let tasks: JiraTask[];
let project: Project;

beforeEach(() => {
  env = createFactoryEnv();
  tasks = [];
  (env.factory.ctx as { jira?: { tasks(id: string): JiraTask[] } }).jira = {
    tasks: () => tasks,
  };
  project = { ...env.project, jira: { site: "acme.atlassian.net", projectKey: "PAY", jql: null } };
});
afterEach(() => env.close());

/** The loop record: intake from Jira passes it through unchanged. */
const loop = () => ({ projectId: env.project.id }) as unknown as FactoryLoop;

describe("intake from Jira", () => {
  it("takes in labelled tasks that aren't done, once each", async () => {
    tasks = [
      task("PAY-2"),
      task("PAY-10", { labels: ["CodeFactory", "payments"], type: "Story" }),
      task("PAY-3", { labels: ["payments"] }),
      task("PAY-4", { statusCategory: "done" }),
    ];
    await intakeJiraTasks(env.factory.ctx, project, loop());
    await intakeJiraTasks(env.factory.ctx, project, loop());
    const items = env.factory.ctx.store
      .items(env.project.id)
      .sort((a, b) => a.workKey.localeCompare(b.workKey, undefined, { numeric: true }));
    expect(items.map((i) => [i.workKey, i.source, i.stage, i.trust])).toEqual([
      ["jira:PAY-2", "jira", "candidate", "admitted"],
      ["jira:PAY-10", "jira", "candidate", "admitted"],
    ]);
    expect(items[0]?.title).toBe("PAY-2: Task PAY-2");
    expect(items[0]?.summary).toBe(
      "What PAY-2 is about\n\nJira task: https://acme.atlassian.net/browse/PAY-2",
    );
    expect(items[0]?.author).toBe("Grace Hopper");
  });

  it("does nothing for a project that isn't linked", async () => {
    tasks = [task("PAY-2")];
    await intakeJiraTasks(env.factory.ctx, env.project, loop());
    expect(env.factory.ctx.store.items(env.project.id)).toEqual([]);
  });

  it("classifies from the task's type and makes no GitHub issue for it", async () => {
    tasks = [task("PAY-2")];
    await intakeJiraTasks(env.factory.ctx, project, loop());
    await classifyPending(env.factory.ctx, project);
    const [item] = env.factory.ctx.store.items(env.project.id);
    expect(item).toMatchObject({
      stage: "backlog",
      type: "bug",
      issue: null,
      workKey: "jira:PAY-2",
    });
    expect(item?.classification?.by).toBe("label");
    expect(env.gh.issues).toEqual([]);
  });
});

describe("a Jira task's labels", () => {
  it("is labelled for the factory whatever the case", () => {
    expect(labelledForFactory({ labels: ["CODEFACTORY"] })).toBe(true);
    expect(labelledForFactory({ labels: ["codefactory-later"] })).toBe(false);
  });

  it("adds its type as a label the classifier reads", () => {
    expect(jiraTypeLabels({ labels: ["x"], type: "Bug" })).toEqual(["x", "bug"]);
    expect(jiraTypeLabels({ labels: [], type: "Story" })).toEqual(["feature"]);
    expect(jiraTypeLabels({ labels: [], type: "Sub-task" })).toEqual([]);
    expect(jiraTypeLabels({ labels: [], type: null })).toEqual([]);
  });
});
