import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningRunner, startRunner } from "../src";
import { removeDir, TestServer, tempDir } from "./helpers";

/**
 * What the runner says it can do in its `welcome`. The server sends `workspace.reset` only to a
 * runner that says its reset drops no commit (§10.1, One worktree per piece of work), so this
 * runner, whose reset compares the commits first (`workspace-reset.test.ts`), has to say so.
 */

let home: string;
let runner: RunningRunner;
let server: TestServer;

beforeEach(async () => {
  home = tempDir("codefactory-welcome-");
  runner = await startRunner({ home });
  server = await TestServer.attach(runner);
});
afterEach(async () => {
  await server.close();
  await runner.close();
  removeDir(home);
});

describe("the runner's welcome", () => {
  it("says its reset drops no commit", () => {
    const welcome = server.messages.find((m) => m.type === "welcome");
    expect(welcome?.type === "welcome" && welcome.capabilities).toMatchObject({
      git: true,
      resetKeepsCommits: true,
      unattendedPolicy: true,
      unattendedOpenAccess: true,
    });
  });
});
