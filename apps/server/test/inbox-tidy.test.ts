import { defaultSettings, type InboxItem, type Settings } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pmMayResolve, resolveInboxItem } from "../src/mcp/tools/pm/inbox";
import { triageItemId } from "../src/services/automations/triage";
import { TriageOnClose } from "../src/services/automations/triage-close";
import { createGithubEnv, type GithubEnv } from "./support/github-env";

let env: GithubEnv;
let settings: Settings;
let service: TriageOnClose;

beforeEach(() => {
  env = createGithubEnv();
  settings = defaultSettings();
  service = new TriageOnClose({
    store: env.store,
    inbox: env.inbox,
    settings: () => settings,
    issue: (projectId, number) => env.service.data.issue(projectId, number),
  });
});

afterEach(async () => {
  service.stop();
  await env.close();
});

const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

const sync = async () => {
  await env.service.syncNow(env.githubProject.id);
  await settle();
};

function item(patch: Partial<InboxItem> = {}): InboxItem {
  const now = "2026-11-07T10:00:00.000Z";
  return {
    id: triageItemId(env.githubProject.id, 1),
    kind: "triage",
    status: "open",
    priority: "normal",
    notify: "automation",
    title: "Should I take this on? #1 A bug",
    body: "Looks ready",
    projectId: env.githubProject.id,
    sessionId: null,
    threadId: null,
    itemId: null,
    requestId: null,
    issue: { number: 1, url: "https://github.com/o/r/issues/1" },
    pr: null,
    automationRunId: null,
    createdAt: now,
    updatedAt: now,
    resolvedAt: null,
    resolution: null,
    ...patch,
  };
}

const closeIssue = () =>
  env.gh.touch(1, (i) => {
    i.state = "closed";
    i.closedAt = "2026-11-07T10:30:00Z";
  });

describe("triage decisions close with their issue", () => {
  it("settles the open decision when the sync sees the issue closed", async () => {
    service.start();
    env.gh.addIssue({ title: "A bug" });
    await sync();
    env.inbox.put(item());
    closeIssue();
    await sync();
    const settled = env.inbox.get(item().id);
    expect(settled.status).toBe("resolved");
    expect(settled.resolution).toEqual({ by: "codefactory", note: "Issue #1 closed" });
  });

  it("catches up at start on issues closed meanwhile, and does nothing when off", async () => {
    env.gh.addIssue({ title: "A bug" });
    await sync();
    env.inbox.put(item());
    closeIssue();
    await sync();
    settings = { ...settings, automations: { ...settings.automations, tidyInbox: false } };
    expect(service.catchUp()).toEqual([]);
    expect(env.inbox.get(item().id).status).toBe("open");
    settings = defaultSettings();
    expect(service.catchUp()).toEqual([item().id]);
  });

  it("leaves the decision of an issue that is still open", async () => {
    env.gh.addIssue({ title: "A bug" });
    await sync();
    env.inbox.put(item());
    expect(service.catchUp()).toEqual([]);
    expect(env.inbox.get(item().id).status).toBe("open");
  });
});

describe("the Assistant resolves stale items", () => {
  const call = (inboxItemId: string, projectId = env.githubProject.id) => {
    const services = { inbox: env.inbox, settings: { get: () => settings } };
    const ctx = { services, projectId } as never;
    return resolveInboxItem.handler({ inboxItemId, reason: "Already being worked on" }, ctx);
  };

  it("may resolve triage decisions and informational messages only", () => {
    expect(pmMayResolve({ kind: "triage", notify: "automation" })).toBe(true);
    expect(pmMayResolve({ kind: "message", notify: "automation" })).toBe(true);
    expect(pmMayResolve({ kind: "message", notify: "needs_you" })).toBe(false);
    expect(pmMayResolve({ kind: "approval", notify: "needs_you" })).toBe(false);
    expect(pmMayResolve({ kind: "question", notify: "needs_you" })).toBe(false);
  });

  it("resolves its project's triage decision with its reason, and refuses the rest", async () => {
    env.inbox.put(item());
    env.inbox.put(item({ id: "q1", kind: "question", notify: "needs_you" }));
    await call(item().id);
    expect(env.inbox.get(item().id).resolution).toEqual({
      by: "pm",
      note: "The Assistant resolved it: Already being worked on",
    });
    await expect(call("q1")).rejects.toThrow(/stays with the user/);
    await expect(call(item().id)).rejects.toThrow(/already resolved/);
    await expect(call("q1", "other-project")).rejects.toThrow(/No inbox item/);
  });

  it("refuses when tidying the inbox is off", async () => {
    settings = { ...settings, automations: { ...settings.automations, tidyInbox: false } };
    env.inbox.put(item());
    await expect(call(item().id)).rejects.toThrow(/turned off/);
    expect(env.inbox.get(item().id).status).toBe("open");
  });
});
