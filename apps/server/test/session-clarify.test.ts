import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentEventOf, agentEventToNewEvent, type Item } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { readSessionClarify, sessionClarify } from "../src/services/sessions/clarify";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

/**
 * A session's Clarify record (gated flows §16.5), read from its items alone: its first question to
 * the person, before or after its first file change.
 */

let dir: string;
let database: Database;
let store: EventStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-clarify-"));
  database = openDatabase(join(dir, "codefactory.db"));
  store = new EventStore(database.db);
  store.append([{ type: "session.created", sessionId: "s1", payload: { session: sampleSession } }]);
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

/** Store an item as the runner's ingestion does, in order. */
function record(item: Item, done = true): void {
  const event: AgentEventOf<"item.completed" | "item.started"> = {
    type: done ? "item.completed" : "item.started",
    threadId: "t1",
    turnId: "u1",
    item,
  };
  store.append([agentEventToNewEvent("s1", event)]);
}

const question = (id: string, patch: Partial<Item> = {}): Item =>
  ({
    id,
    kind: "user_question",
    status: "in_progress",
    requestId: `r-${id}`,
    questions: [{ id: "q", question: "Which limit?", options: [], multiSelect: false }],
    ...patch,
  }) as Item;

const edit = (id: string, files = 1, status: Item["status"] = "completed"): Item => ({
  id,
  kind: "tool_call",
  toolKind: "file_edit",
  status,
  toolName: "Edit",
  changes: Array.from({ length: files }, (_, i) => ({ path: `src/f${i}.ts`, change: "modify" })),
});

const read = () => readSessionClarify(database.db, "s1");

describe("a session's Clarify record", () => {
  it("is empty before anything was asked or changed", () => {
    record({ id: "m", kind: "assistant_message", status: "completed", text: "I'll ask first" });
    expect(read()).toEqual({ question: null, changedFirst: false });
  });

  it("holds the open question asked before any change", () => {
    record(question("a"), false);
    expect(read()).toEqual({
      question: { status: "in_progress", decidedBy: null, changedAfter: false },
      changedFirst: false,
    });
  });

  it("says who answered, and that code changed after it", () => {
    record(question("a", { status: "completed", decidedBy: "pm" }));
    record(edit("e1"));
    expect(read().question).toEqual({ status: "completed", decidedBy: "pm", changedAfter: true });
  });

  it("is a change first when the agent edited files before asking", () => {
    record(edit("e1"));
    record(question("a"), false);
    expect(read()).toEqual({ question: null, changedFirst: true });
  });

  it("ignores MCP forms, failed edits and edits that changed nothing", () => {
    record(question("form", { mcpServer: "deploy" }), false);
    record(edit("e-failed", 1, "failed"));
    record(edit("e-empty", 0));
    expect(read()).toEqual({ question: null, changedFirst: false });
  });

  it("is read only where Clarify applies", () => {
    const github = { kind: "github", autonomyMode: "assisted" } as const;
    const issue = { number: 3, url: "https://github.com/a/b/issues/3" };
    expect(sessionClarify(database.db, { id: "s1", issue: null }, github)).toBeNull();
    expect(sessionClarify(database.db, { id: "s1", issue }, github)).toEqual({
      question: null,
      changedFirst: false,
    });
  });
});
