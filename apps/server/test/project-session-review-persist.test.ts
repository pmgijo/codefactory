import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEnvelope } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { applyProjection } from "../src/events/projector";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { ProjectService } from "../src/services/projects/project-service";
import { removeTree } from "./support/remove-tree";

/**
 * A project's own settings that the log carries must come back out of the `projects` table:
 * the server reads projects from it. `sessionReview` was written to the log and lost from the
 * table, so the server never saw the switch (§9 Reviewing a session).
 */

let dir: string;
const opened: Database[] = [];
let service: ProjectService;
let store: EventStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-project-settings-"));
  const db = openDatabase(join(dir, "a.db"));
  opened.push(db);
  store = new EventStore(db.db);
  service = new ProjectService({
    db: db.db,
    store,
    exec: runTool,
    projectsDir: join(dir, "clones"),
  });
});

afterEach(async () => {
  for (const db of opened.splice(0)) db.close();
  await removeTree(dir);
});

async function add(): Promise<string> {
  const path = join(dir, "work", "app");
  mkdirSync(path, { recursive: true });
  return (await service.create({ source: { type: "local", path } })).project.id;
}

describe("a project's review switch", () => {
  it("is read back from the table after it is set, and cleared with null", async () => {
    const id = await add();
    expect(service.get(id).sessionReview).toBeUndefined();
    service.update(id, { sessionReview: false });
    expect(service.get(id).sessionReview).toBe(false);
    expect(service.list().find((p) => p.id === id)?.sessionReview).toBe(false);
    service.update(id, { sessionReview: true });
    expect(service.get(id).sessionReview).toBe(true);
    // Back on the mode's default: absent, not false.
    service.update(id, { sessionReview: null });
    expect(service.get(id).sessionReview).toBeUndefined();
  });

  it("survives a rebuild of the projections from the log", async () => {
    const id = await add();
    service.update(id, { sessionReview: false });
    const rebuilt = openDatabase(join(dir, "rebuilt.db"));
    opened.push(rebuilt);
    rebuilt.db.transaction((tx) => {
      for (const raw of store.listAfter(0, 10_000)) applyProjection(tx, EventEnvelope.parse(raw));
    });
    const again = new ProjectService({
      db: rebuilt.db,
      store: new EventStore(rebuilt.db),
      exec: runTool,
      projectsDir: join(dir, "clones"),
    });
    expect(again.get(id).sessionReview).toBe(false);
  });
});
