import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentEventToNewEvent, type NewEvent, type StorageSettings } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { McpTokenStore } from "../src/mcp/tokens";
import { StorageService } from "../src/services/storage/storage-service";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

const NOW = new Date("2026-12-06T10:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

/** A session's life as the log records it: copies of the session and a streamed reply. */
function sessionLife(id: string, archivedAt: string | null): NewEvent[] {
  const a = (e: Parameters<typeof agentEventToNewEvent>[1]) => agentEventToNewEvent(id, e);
  const session = { ...sampleSession, id };
  const item = { id: "i1", kind: "assistant_message" as const, text: "" };
  return [
    { type: "session.created", sessionId: id, payload: { session } },
    { type: "session.updated", sessionId: id, payload: { session: { ...session, title: "A" } } },
    a({ type: "thread.started", thread: { id: "t1" } }),
    a({ type: "turn.started", threadId: "t1", turnId: "u1" }),
    a({
      type: "item.started",
      threadId: "t1",
      turnId: "u1",
      item: { ...item, status: "in_progress" },
    }),
    a({
      type: "item.delta",
      threadId: "t1",
      turnId: "u1",
      itemId: "i1",
      delta: { type: "text", text: "Hello " },
    }),
    a({
      type: "item.updated",
      threadId: "t1",
      turnId: "u1",
      item: { ...item, status: "in_progress", text: "Hello" },
    }),
    a({
      type: "item.updated",
      threadId: "t1",
      turnId: "u1",
      item: { ...item, status: "in_progress", text: "Hello wor" },
    }),
    a({
      type: "item.completed",
      threadId: "t1",
      turnId: "u1",
      item: { ...item, status: "completed", text: "Hello world" },
    }),
    a({ type: "turn.completed", threadId: "t1", turnId: "u1" }),
    {
      type: "session.updated",
      sessionId: id,
      payload: { session: { ...session, title: "B", status: "idle", archivedAt } },
    },
  ];
}

describe("the storage cleanup", () => {
  let dir: string;
  let db: Database;
  let store: EventStore;
  let storage: StorageService;
  let settings: StorageSettings;

  const count = (sql: string, ...args: string[]) =>
    Number((db.client.prepare(sql).get(...args) as { n: number }).n);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "codefactory-storage-"));
    db = openDatabase(join(dir, "codefactory.db"));
    store = new EventStore(db.db);
    settings = { autoCleanup: false, keepDays: 30, deleteTranscripts: false };
    storage = new StorageService({
      db: db.client,
      file: join(dir, "codefactory.db"),
      backupDir: join(dir, "backups", "database"),
      resultFile: join(dir, "storage-cleanup.json"),
      settings: () => settings,
      now: () => NOW,
    });
    // An old session archived 100 days ago, and one still in use, both with 100-day-old history.
    store.append([...sessionLife("old", daysAgo(100)), ...sessionLife("live", null)]);
    db.client.prepare("UPDATE events SET ts = ?").run(daysAgo(100));
    db.client.prepare("UPDATE sessions SET archived_at = ? WHERE id = 'old'").run(daysAgo(100));
    // Recent history is never touched: a fresh copy and a streamed piece of the live session.
    store.append([
      {
        type: "session.updated",
        sessionId: "live",
        payload: { session: { ...sampleSession, id: "live", title: "C" } },
      },
      agentEventToNewEvent("live", {
        type: "item.delta",
        threadId: "t1",
        turnId: "u2",
        itemId: "i2",
        delta: { type: "text", text: "Hi" },
      }),
    ]);
    db.client.prepare("UPDATE events SET ts = ? WHERE ts > ?").run(daysAgo(1), daysAgo(50));
  });

  afterEach(async () => {
    db.close();
    await removeTree(dir);
  });

  it("removes only superseded history, and says beforehand what it will remove", () => {
    const before = count("SELECT count(*) AS n FROM events");
    // Every copy of a session but its newest, the old streamed pieces and the item updates.
    const superseded =
      count("SELECT count(*) AS n FROM events WHERE type = 'session.updated'") -
      2 +
      count(
        "SELECT count(*) AS n FROM events WHERE type = 'agent.item.delta' AND ts < ?",
        daysAgo(30),
      ) +
      count("SELECT count(*) AS n FROM events WHERE type = 'agent.item.updated'");
    expect(superseded).toBeGreaterThan(6);
    const preview = storage.preview({ olderThanDays: 30 });
    expect(preview).toMatchObject({ events: superseded, transcripts: 0, items: 0, tokens: 0 });
    const result = storage.cleanup({ olderThanDays: 30, backup: false });
    expect(result).toMatchObject({
      events: superseded,
      items: 0,
      tokens: 0,
      backup: null,
      trigger: "manual",
    });
    expect(count("SELECT count(*) AS n FROM events")).toBe(before - superseded);
    // Each session's newest copy, every finished item and the recent history stay.
    expect(
      count(
        "SELECT count(*) AS n FROM events WHERE type = 'session.updated' AND session_id = 'old'",
      ),
    ).toBe(1);
    expect(count("SELECT count(*) AS n FROM events WHERE type = 'agent.item.completed'")).toBe(2);
    expect(count("SELECT count(*) AS n FROM events WHERE type = 'agent.item.delta'")).toBe(1);
    expect(count("SELECT count(*) AS n FROM events WHERE type = 'agent.item.updated'")).toBe(0);
    // The projections are as they were: both sessions and both transcripts.
    expect(count("SELECT count(*) AS n FROM sessions")).toBe(2);
    expect(count("SELECT count(*) AS n FROM items")).toBe(2);
    expect(storage.lastCleanup()).toEqual(result);
    // Nothing more to remove.
    expect(storage.preview({ olderThanDays: 30 })).toMatchObject({ events: 0, tokens: 0 });
  });

  it("deletes the transcripts of old archived sessions only when asked", () => {
    expect(storage.preview({ olderThanDays: 30, deleteTranscripts: true })).toMatchObject({
      transcripts: 1,
      items: 1,
    });
    storage.cleanup({ olderThanDays: 30, deleteTranscripts: true, backup: false });
    expect(count("SELECT count(*) AS n FROM items WHERE session_id = 'old'")).toBe(0);
    expect(count("SELECT count(*) AS n FROM items WHERE session_id = 'live'")).toBe(1);
    // The archived session stays listed, with its newest copy in the log to rebuild it from.
    expect(count("SELECT count(*) AS n FROM sessions WHERE id = 'old'")).toBe(1);
    expect(count("SELECT count(*) AS n FROM events WHERE session_id = 'old'")).toBe(1);
    expect(
      count(
        "SELECT count(*) AS n FROM events WHERE session_id = 'old' AND type = 'session.updated'",
      ),
    ).toBe(1);
  });

  it("deletes access tokens revoked over a day ago, and every day by itself", () => {
    const tokens = new McpTokenStore(db.db);
    tokens.mint({ role: "agent", sessionId: "live", projectId: null });
    tokens.mint({ role: "agent", sessionId: "old", projectId: null });
    tokens.revokeSession("old");
    tokens.mint({ role: "agent", sessionId: "old", projectId: null });
    db.client
      .prepare("UPDATE mcp_tokens SET revoked_at = ? WHERE revoked_at IS NOT NULL")
      .run(daysAgo(2));
    tokens.revokeSession("old");
    // One revoked two days ago goes; the live one and the one revoked just now stay.
    expect(storage.preview({ olderThanDays: 30 }).tokens).toBe(1);
    storage.daily();
    expect(count("SELECT count(*) AS n FROM mcp_tokens")).toBe(2);
    // The daily cleanup is off: the log is as it was.
    expect(storage.lastCleanup()).toBeNull();
    settings = { ...settings, autoCleanup: true };
    const expected = storage.preview({ olderThanDays: 30 }).events;
    storage.daily();
    expect(storage.lastCleanup()).toMatchObject({
      trigger: "auto",
      events: expected,
      backup: null,
    });
  });

  it("saves a backup copy first and keeps the newest two", () => {
    const backups = join(dir, "backups", "database");
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, "codefactory-2026-01-01T00-00-00-000Z.db"), "old");
    writeFileSync(join(backups, "codefactory-2026-02-01T00-00-00-000Z.db"), "older");
    const result = storage.cleanup({ olderThanDays: 30 });
    expect(result.backup).toMatch(/^codefactory-2026-12-06T10-00-00-000Z\.db$/);
    expect(existsSync(join(backups, result.backup ?? ""))).toBe(true);
    expect(storage.backups()).toHaveLength(2);
    // The copy is a database with everything that was there before.
    const copy = openDatabase(join(backups, result.backup ?? ""));
    expect(
      Number((copy.client.prepare("SELECT count(*) AS n FROM events").get() as { n: number }).n),
    ).toBeGreaterThan(count("SELECT count(*) AS n FROM events"));
    copy.close();
  });

  it("measures each part of the database", () => {
    const status = storage.status();
    expect(status.parts.map((p) => p.id)).toEqual([
      "log",
      "transcripts",
      "search",
      "tokens",
      "other",
      "unused",
    ]);
    expect(status.parts[0]?.rows).toBe(count("SELECT count(*) AS n FROM events"));
    expect(status.sessions).toEqual({ total: 2, archived: 1 });
    expect(status.bytes).toBeGreaterThan(0);
  });
});
