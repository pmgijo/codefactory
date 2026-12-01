import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GateResult } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { prGates } from "../src/db/schema";
import { EventStore } from "../src/events/store";
import { PrGateStore } from "../src/services/pr-gates/store";
import { removeTree } from "./support/remove-tree";

/**
 * The gates of a session's pull request, stored (§9): one record per pull request, written as
 * an event with its projection, so it is there after a restart and can be rebuilt from the log.
 */

let dir: string;
let database: Database;
let events: EventStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-pr-gates-"));
  database = openDatabase(join(dir, "codefactory.db"));
  events = new EventStore(database.db);
});
afterEach(async () => {
  database.close();
  await removeTree(dir);
});

const AT = "2026-11-30T10:00:00.000Z";
const result = (head: string): GateResult => ({
  command: "pnpm test",
  kind: "tests",
  source: "pr",
  head,
  status: "passed",
  exitCode: 0,
  at: AT,
});

describe("a pull request's gate record", () => {
  it("is created by its first change, keyed by project and number", () => {
    const store = new PrGateStore(database.db, events, () => new Date(AT));
    expect(store.find("p1", 42)).toBeUndefined();
    const made = store.update("p1", 42, (r) => ({ ...r, gates: [result("abc")] }));
    expect(made).toMatchObject({
      id: "p1:42",
      projectId: "p1",
      number: 42,
      gates: [result("abc")],
      diffRules: null,
      allowances: [],
      revised: null,
      revises: 0,
      createdAt: AT,
      updatedAt: AT,
    });
    expect(store.find("p1", 42)).toEqual(made);
    // Another pull request, and the same number in another project, have their own.
    expect(store.find("p1", 43)).toBeUndefined();
    expect(store.find("p2", 42)).toBeUndefined();
  });

  it("is written as one event per change, and nothing for a change that changes nothing", () => {
    const store = new PrGateStore(database.db, events);
    const before = events.headSeq();
    store.update("p1", 42, (r) => ({ ...r, revises: 1 }));
    store.update("p1", 42, (r) => r);
    store.update("p1", 42, (r) => ({ ...r, revises: 2 }));
    const written = events.listAfter(before, 100);
    expect(written.map((e) => e.type)).toEqual(["pr_gates.updated", "pr_gates.updated"]);
    expect(store.find("p1", 42)?.revises).toBe(2);
    // One row per pull request, however often it changed.
    expect(database.db.select().from(prGates).all()).toHaveLength(1);
  });

  it("is still there when the database is opened again", () => {
    new PrGateStore(database.db, events).update("p1", 42, (r) => ({
      ...r,
      gates: [result("abc")],
    }));
    database.close();
    database = openDatabase(join(dir, "codefactory.db"));
    events = new EventStore(database.db);
    expect(new PrGateStore(database.db, events).find("p1", 42)?.gates).toEqual([result("abc")]);
  });
});
