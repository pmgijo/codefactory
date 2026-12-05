import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InboxItem } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { digestInboxId, settleOlderDigests } from "../src/services/factory/digest";
import { InboxService } from "../src/services/inbox-service";
import { usageSettlements } from "../src/services/usage/alert-settle";
import type { AlertSpec } from "../src/services/usage/alerts";
import { UsageService } from "../src/services/usage/usage-service";
import { removeTree } from "./support/remove-tree";

const NOW = Date.parse("2026-11-07T15:00:00.000Z");
const limitId = (window: string, resetsAt: string, level: "warning" | "limited") =>
  `inbox:usage:limit:claude:${window}:${resetsAt}:${level}`;
const spec = (id: string): AlertSpec => ({
  id,
  title: id,
  body: "",
  priority: "normal",
  projectId: null,
});
const state = (current: string[] = [], budgets: [string, string][] = []) => ({
  now: NOW,
  current: current.map(spec),
  budgetPeriods: new Map(budgets),
  providerBudgetPeriods: new Map<string, string>(),
});

describe("usage alerts that no longer hold", () => {
  it("settle a rate-limit alert once its window reset", () => {
    const past = limitId("5h", "2026-11-07T14:00:00.000Z", "limited");
    const ahead = limitId("weekly", "2026-11-10T00:00:00.000Z", "warning");
    expect(usageSettlements([past, ahead], state([ahead]))).toEqual([
      { id: past, note: "The window reset" },
    ]);
  });

  it("settle a warning once the same window reached its limit, or a later window started", () => {
    const warning = limitId("weekly", "2026-11-10T00:00:00.000Z", "warning");
    const limited = limitId("weekly", "2026-11-10T00:00:00.000Z", "limited");
    expect(usageSettlements([warning, limited], state([limited]))).toEqual([
      { id: warning, note: "A newer alert replaced it" },
    ]);
    const next = limitId("weekly", "2026-11-17T00:00:00.000Z", "warning");
    expect(usageSettlements([limited], state([next]))).toEqual([
      { id: limited, note: "A new window started" },
    ]);
  });

  it("keep an alert of unknown reset, and one that still holds", () => {
    const unknown = limitId("5h", "unknown", "limited");
    expect(usageSettlements([unknown], state([unknown]))).toEqual([]);
    // The provider's reading may be missing right now: no current alert alone settles nothing.
    expect(usageSettlements([unknown], state())).toEqual([]);
  });

  it("settle a budget alert when its period ended, its budget went or it was exceeded", () => {
    const warned = "inbox:usage:budget:daily:2026-11-06:warning";
    const today = "inbox:usage:budget:daily:2026-11-07:warning";
    const exceeded = "inbox:usage:budget:daily:2026-11-07:exceeded";
    const gone = "inbox:usage:budget:old:2026-11-07:exceeded";
    expect(
      usageSettlements(
        [warned, today, gone, "inbox:other"],
        state([exceeded], [["daily", "2026-11-07"]]),
      ),
    ).toEqual([
      { id: warned, note: "A new budget period started" },
      { id: today, note: "A newer alert replaced it" },
      { id: gone, note: "The budget was removed" },
    ]);
  });
});

describe("settling stale alerts and digests in the inbox", () => {
  let dir: string;
  let database: Database;
  let store: EventStore;
  let inbox: InboxService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    dir = mkdtempSync(join(tmpdir(), "codefactory-settle-"));
    database = openDatabase(join(dir, "codefactory.db"));
    store = new EventStore(database.db);
    inbox = new InboxService(database.db, store, () => async () => undefined);
  });

  afterEach(async () => {
    database.close();
    await removeTree(dir);
    vi.useRealTimers();
  });

  const item = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({
    id,
    kind: "message",
    status: "open",
    priority: "normal",
    notify: "needs_you",
    title: id,
    body: null,
    projectId: null,
    sessionId: null,
    threadId: null,
    itemId: null,
    requestId: null,
    issue: null,
    pr: null,
    automationRunId: null,
    createdAt: new Date(NOW).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    resolvedAt: null,
    resolution: null,
    ...extra,
  });

  it("keep only the newest digest of a project open", () => {
    const digest = (projectId: string, day: string) =>
      inbox.put(
        item(digestInboxId(projectId, day), {
          kind: "automation_result",
          notify: "factory",
          projectId,
        }),
      );
    digest("p1", "2026-11-05");
    digest("p1", "2026-11-06");
    digest("p2", "2026-11-05");
    digest("p1", "2026-11-07");
    settleOlderDigests(inbox, "p1", "2026-11-07");
    expect(
      inbox
        .list()
        .map((i) => i.id)
        .sort(),
    ).toEqual([digestInboxId("p1", "2026-11-07"), digestInboxId("p2", "2026-11-05")]);
    expect(inbox.get(digestInboxId("p1", "2026-11-05"))).toMatchObject({
      status: "resolved",
      resolution: { by: "codefactory", note: "A newer digest replaced it" },
    });
  });

  it("settle a usage alert whose window reset when alerts are checked", async () => {
    const usage = new UsageService({
      db: database.db,
      store,
      settingsFile: join(dir, "usage-settings.json"),
      billing: async () => ({}),
      now: () => NOW,
    });
    usage.saveSettings({ timezone: "UTC" });
    const reset = limitId("5h", "2026-11-07T14:00:00.000Z", "limited");
    inbox.put(item(reset, { priority: "high" }));
    inbox.put(item("inbox:someone-else"));
    await usage.checkAlerts();
    expect(inbox.get(reset)).toMatchObject({
      status: "resolved",
      resolution: { by: "codefactory", note: "The window reset" },
    });
    expect(inbox.get("inbox:someone-else").status).toBe("open");
    usage.stop();
  });
});
