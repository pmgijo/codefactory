import type { FactoryLoop, JiraTask, Project } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyPending } from "../src/services/factory/intake";
import {
  intakeJiraTasks,
  jiraTypeLabels,
  labelledForFactory,
  whyNotMine,
} from "../src/services/factory/intake-jira";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * The software factory and Jira (`docs/jira-issue-source.md` §12): each person's CodeFactory takes
 * in only the tasks assigned to the account it is signed in with and labelled `codefactory`, as
 * admitted items with no GitHub issue made for them, and stops an item whose task stops being
 * theirs. Nothing happens while the account or a good read is unknown.
 */

const ME = "acc-me";

const task = (key: string, over: Partial<JiraTask> = {}): JiraTask => ({
  projectId: "p",
  key,
  summary: `Task ${key}`,
  status: "To Do",
  statusCategory: "todo",
  type: "Bug",
  priority: null,
  assignee: "Ada Lovelace",
  assigneeId: ME,
  reporter: "Grace Hopper",
  labels: ["codefactory"],
  description: `What ${key} is about`,
  url: `https://acme.atlassian.net/browse/${key}`,
  updatedAt: null,
  ...over,
});

let env: FactoryEnv;
let tasks: JiraTask[];
let me: string | null;
let healthy: boolean;
let project: Project;

beforeEach(() => {
  env = createFactoryEnv();
  tasks = [];
  me = ME;
  healthy = true;
  (env.factory.ctx as { jira?: unknown }).jira = {
    tasks: () => tasks,
    me: () => me,
    healthy: () => healthy,
  };
  project = { ...env.project, jira: { site: "acme.atlassian.net", projectKey: "PAY", jql: null } };
});
afterEach(() => env.close());

/** The loop record: intake from Jira passes it through unchanged. */
const loop = () => ({ projectId: env.project.id }) as unknown as FactoryLoop;
const tick = () => intakeJiraTasks(env.factory.ctx, project, loop());
const items = () =>
  env.factory.ctx.store
    .items(env.project.id)
    .sort((a, b) => a.workKey.localeCompare(b.workKey, undefined, { numeric: true }));

describe("intake from Jira", () => {
  it("takes in only the person's labelled tasks that aren't done, once each", async () => {
    tasks = [
      task("PAY-2"),
      task("PAY-10", { labels: ["CodeFactory", "payments"], type: "Story" }),
      task("PAY-3", { labels: ["payments"] }),
      task("PAY-4", { statusCategory: "done" }),
      task("PAY-5", { assigneeId: "acc-someone-else", assignee: "Grace Hopper" }),
      task("PAY-6", { assigneeId: null, assignee: null }),
    ];
    await tick();
    await tick();
    expect(items().map((i) => [i.workKey, i.source, i.stage, i.trust])).toEqual([
      ["jira:PAY-2", "jira", "candidate", "admitted"],
      ["jira:PAY-10", "jira", "candidate", "admitted"],
    ]);
    expect(items()[0]?.title).toBe("PAY-2: Task PAY-2");
    expect(items()[0]?.summary).toBe(
      "What PAY-2 is about\n\nJira task: https://acme.atlassian.net/browse/PAY-2",
    );
  });

  it("does nothing without a link, the signed-in account or a good read", async () => {
    tasks = [task("PAY-2")];
    await intakeJiraTasks(env.factory.ctx, env.project, loop());
    me = null;
    await tick();
    me = ME;
    healthy = false;
    await tick();
    expect(items()).toEqual([]);
  });

  it("classifies from the task's type and makes no GitHub issue for it", async () => {
    tasks = [task("PAY-2")];
    await tick();
    await classifyPending(env.factory.ctx, project);
    expect(items()[0]).toMatchObject({ stage: "backlog", type: "bug", issue: null });
    expect(items()[0]?.classification?.by).toBe("label");
    expect(env.gh.issues).toEqual([]);
  });
});

describe("a task that stops being the person's", () => {
  it("drops an item no agent works on yet", async () => {
    tasks = [task("PAY-2"), task("PAY-3")];
    await tick();
    tasks = [task("PAY-2", { assigneeId: "acc-other", assignee: "Grace Hopper" })];
    await tick();
    expect(items().map((i) => [i.workKey, i.stage, i.reason])).toEqual([
      ["jira:PAY-2", "rejected", "PAY-2 was reassigned to Grace Hopper in Jira"],
      [
        "jira:PAY-3",
        "rejected",
        "PAY-3 is done in Jira or no longer matches the project's Jira link",
      ],
    ]);
  });

  it("stops the builder of an item being built, as the person's call", async () => {
    tasks = [task("PAY-2")];
    await tick();
    const [item] = items();
    env.factory.ctx.store.updateItem(item?.id ?? "", (i) => ({
      ...i,
      stage: "building",
      builderSessionId: "s-builder",
    }));
    tasks = [task("PAY-2", { statusCategory: "done" })];
    await tick();
    expect(env.stopped).toEqual(["s-builder"]);
    expect(items()[0]?.stop).toMatchObject({
      sessionId: "s-builder",
      by: "user",
      reason: "PAY-2 is done in Jira",
    });
  });

  it("says why, for each way a task stops being the person's", () => {
    expect(whyNotMine(task("A-1"), ME)).toBeNull();
    expect(whyNotMine(task("A-1", { assigneeId: null, assignee: null }), ME)).toBe(
      "was unassigned in Jira",
    );
    expect(whyNotMine(task("A-1", { labels: [] }), ME)).toBe("lost its codefactory label in Jira");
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
  });
});
