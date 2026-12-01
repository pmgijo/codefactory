import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentEventToNewEvent, type Session, type Usage } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { UsageService } from "../src/services/usage/usage-service";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

/**
 * What a session's reviews cost (§9 Reviewing a session): a figure of its own beside the
 * session's totals, never added into them.
 */

let dir: string;
let database: Database;
let store: EventStore;
let usage: UsageService;
const NOW = Date.parse("2026-11-07T15:00:00.000Z");

beforeEach(() => {
  // Events are stamped with the wall clock; pin it, as the ledger's own tests do.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  dir = mkdtempSync(join(tmpdir(), "codefactory-review-cost-"));
  database = openDatabase(join(dir, "codefactory.db"));
  store = new EventStore(database.db);
  usage = new UsageService({
    db: database.db,
    store,
    settingsFile: join(dir, "usage-settings.json"),
    billing: async () => ({ claude: "api" }),
    now: () => NOW,
  });
  usage.saveSettings({ timezone: "UTC" });
  usage.start();
});

afterEach(async () => {
  usage.stop();
  vi.useRealTimers();
  database.close();
  await removeTree(dir);
});

function create(id: string, extra: Partial<Session> = {}) {
  const session: Session = { ...sampleSession, id, provider: "claude", ...extra };
  store.append([{ type: "session.created", sessionId: id, payload: { session } }]);
}

function turn(sessionId: string, turnId: string, costUsd: number) {
  const report = { inputTokens: 100, outputTokens: 10, costUsd } as Usage;
  store.append(
    [
      { type: "thread.started" as const, thread: { id: "t" } },
      { type: "turn.started" as const, threadId: "t", turnId },
      { type: "usage.updated" as const, threadId: "t", turnId, usage: report },
      { type: "turn.completed" as const, threadId: "t", turnId },
    ].map((e) => agentEventToNewEvent(sessionId, e)),
  );
}

const reviewOf = (sessionId: string): Partial<Session> => ({
  workKey: `review:${sessionId}`,
  forkedFrom: { sessionId, checkpoint: null, kind: "review", inPlace: true },
});

describe("a session's usage", () => {
  it("has no review line when it was never reviewed", async () => {
    create("s1");
    turn("s1", "u1", 1.25);
    const s1 = await usage.sessionUsage("s1");
    expect(s1.totals.costUsd).toBeCloseTo(1.25);
    expect(s1.reviews).toBeUndefined();
  });

  it("names what its reviews cost, apart from its own totals", async () => {
    create("s1");
    turn("s1", "u1", 1.25);
    create("r1", reviewOf("s1"));
    turn("r1", "u1", 0.4);
    create("r2", reviewOf("s1"));
    turn("r2", "u1", 0.1);
    // A review of another session, and a session that only shares the work key, don't count.
    create("s2");
    create("r3", reviewOf("s2"));
    turn("r3", "u1", 9);
    create("x1", { workKey: "review:s1" });
    turn("x1", "u1", 9);

    const s1 = await usage.sessionUsage("s1");
    expect(s1.totals.costUsd).toBeCloseTo(1.25);
    expect(s1.totals.turns).toBe(1);
    expect(s1.reviews?.sessions).toBe(2);
    expect(s1.reviews?.totals.costUsd).toBeCloseTo(0.5);
    expect(s1.reviews?.totals.turns).toBe(2);
    // The review's own figure is its own, with no line for itself.
    const r1 = await usage.sessionUsage("r1");
    expect(r1.totals.costUsd).toBeCloseTo(0.4);
    expect(r1.reviews).toBeUndefined();
  });

  it("counts a review that hasn't used anything yet as started, at no cost", async () => {
    create("s1");
    create("r1", reviewOf("s1"));
    const s1 = await usage.sessionUsage("s1");
    expect(s1.reviews).toMatchObject({ sessions: 1, totals: { costUsd: 0, turns: 0 } });
  });

  it("says how many of the reviews were stopped, and nothing when none was", async () => {
    create("s1");
    create("r1", reviewOf("s1"));
    expect((await usage.sessionUsage("s1")).reviews?.stopped).toBeUndefined();
    create("r2", { ...reviewOf("s1"), status: "stopped" });
    create("r3", { ...reviewOf("s1"), status: "idle" });
    const s1 = await usage.sessionUsage("s1");
    expect(s1.reviews).toMatchObject({ sessions: 3, stopped: 1 });
  });

  it("counts the same reviews in `sessions` and in `totals.sessions`", async () => {
    create("s1");
    // One review cancelled before its first turn (no ledger rows), one that used something.
    create("r1", reviewOf("s1"));
    create("r2", reviewOf("s1"));
    turn("r2", "u1", 0.1);
    const s1 = await usage.sessionUsage("s1");
    expect(s1.reviews?.sessions).toBe(2);
    expect(s1.reviews?.totals.sessions).toBe(2);
    // With none of them used, the two still agree (this was 1 and 0).
    create("s2");
    create("r3", reviewOf("s2"));
    const s2 = await usage.sessionUsage("s2");
    expect(s2.reviews).toMatchObject({ sessions: 1, totals: { sessions: 1, turns: 0 } });
  });
});
