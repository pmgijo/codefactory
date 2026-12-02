import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_WORKTREE_FILES, worktreeFilePatterns } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { ProjectService } from "../src/services/projects/project-service";
import { removeTree } from "./support/remove-tree";

// Files to copy into new worktrees (§9): kept per project, through the projection.
let dir: string;
let database: Database;
let projects: ProjectService;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-worktree-files-"));
  database = openDatabase(join(dir, "codefactory.db"));
  projects = new ProjectService({
    db: database.db,
    store: new EventStore(database.db),
    exec: runTool,
    projectsDir: join(dir, "clones"),
  });
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

describe("a project's files to copy into new worktrees", () => {
  it("are the default until set, kept as set, and back to the default with null", async () => {
    const path = join(dir, "work", "app");
    mkdirSync(path, { recursive: true });
    const id = (await projects.create({ source: { type: "local", path } })).project.id;
    expect(projects.get(id).worktreeFiles).toBeUndefined();
    expect(worktreeFilePatterns(projects.get(id))).toEqual(DEFAULT_WORKTREE_FILES);

    projects.update(id, { worktreeFiles: ["apps/*/.env.local", ".env.local"] });
    // Read back from the projection, and kept through other changes.
    projects.update(id, { pinned: true });
    expect(projects.get(id).worktreeFiles).toEqual(["apps/*/.env.local", ".env.local"]);

    projects.update(id, { worktreeFiles: [] });
    expect(worktreeFilePatterns(projects.get(id))).toEqual([]);

    projects.update(id, { worktreeFiles: null });
    expect(projects.get(id).worktreeFiles).toBeUndefined();
  });
});
