import { mkdirSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { WritableFolders } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { ProjectService } from "../src/services/projects/project-service";
import { checkWritableFolders } from "../src/services/projects/writable-folders";
import { type LauncherDeps, SessionLauncher } from "../src/services/sessions/launcher";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

/**
 * A project's extra writable folders (§11.2): Auto and Full still asked before anything outside
 * the session's worktree, such as a merge into the project's own checkout. Listed folders count
 * as the session's own; the user's home and CodeFactory's data folder can never be listed.
 */
let dir: string;
let database: Database;
let projects: ProjectService;
const cfHome = () => join(dir, "cf-home");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-writable-"));
  mkdirSync(cfHome(), { recursive: true });
  database = openDatabase(join(dir, "codefactory.db"));
  projects = new ProjectService({
    db: database.db,
    store: new EventStore(database.db),
    exec: runTool,
    projectsDir: join(dir, "clones"),
    home: cfHome(),
  });
});

afterEach(async () => {
  database.close();
  await removeTree(dir);
});

async function addProject(): Promise<{ id: string; path: string }> {
  const path = join(dir, "work", "app");
  mkdirSync(path, { recursive: true });
  return { id: (await projects.create({ source: { type: "local", path } })).project.id, path };
}

describe("the writable folders contract", () => {
  it("takes absolute folders only, never a whole drive or ..", () => {
    expect(WritableFolders.safeParse(["/Users/me/app", "C:\\work\\app"]).success).toBe(true);
    for (const bad of ["app", "./app", "/", "C:\\", "/Users/me/../other"]) {
      expect(WritableFolders.safeParse([bad]).success, bad).toBe(false);
    }
  });
});

describe("checkWritableFolders", () => {
  it("keeps existing folders once each, and refuses missing, home-wide and CodeFactory's", () => {
    const a = join(dir, "a");
    mkdirSync(a);
    expect(checkWritableFolders([a, `${a}/`, a], cfHome())).toEqual([a]);
    const code = (folders: string[]) => {
      try {
        checkWritableFolders(folders, cfHome());
        return "ok";
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(code([join(dir, "missing")])).toBe("folder_not_found");
    expect(code([homedir()])).toBe("folder_too_wide");
    expect(code([dirname(homedir())])).toBe("folder_too_wide");
    expect(code([cfHome()])).toBe("folder_guarded");
    expect(code([dir])).toBe("folder_guarded");
    mkdirSync(join(cfHome(), "wt"));
    expect(code([join(cfHome(), "wt")])).toBe("folder_guarded");
  });
});

describe("a project's writable folders", () => {
  it("are saved, read back, cleared, and reach the project's agent sessions only", async () => {
    const { id, path } = await addProject();
    expect(projects.get(id).writableFolders).toBeUndefined();
    expect(projects.update(id, { writableFolders: [path] }).writableFolders).toEqual([path]);
    expect(projects.get(id).writableFolders).toEqual([path]);

    const launcher = new SessionLauncher({
      runner: { mcpProxyUrl: () => null },
      projects,
      home: cfHome(),
    } as unknown as LauncherDeps);
    const agent = { ...sampleSession, role: "agent" as const, projectId: id };
    expect(launcher.sessionOptions(agent).additionalDirectories).toEqual([path]);
    expect(launcher.sessionOptions({ ...agent, role: "pm" }).additionalDirectories).toEqual([]);

    projects.update(id, { writableFolders: [] });
    expect(projects.get(id).writableFolders).toBeUndefined();
    expect(launcher.sessionOptions(agent).additionalDirectories).toEqual([]);
  });
});
