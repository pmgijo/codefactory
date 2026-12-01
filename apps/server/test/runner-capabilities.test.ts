import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_RUNNER_ID, type RunnerCapabilities } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { RunnerHub } from "../src/runner/hub";
import { resetKeepsCommits } from "../src/services/runner-port";
import { type FakeRunner, startFakeRunner } from "./support/fake-runner";
import { removeTree } from "./support/remove-tree";

/**
 * What a runner says it can do in its `welcome` reaches whoever asks its port (§10.1, One
 * worktree per piece of work): a reset is sent only to a runner that said its reset drops no
 * commit. These drive the real `RunnerHub` and `RunnerClient` against a scripted runner.
 */

let dir: string;
let database: Database;
let hub: RunnerHub | undefined;
const runners: FakeRunner[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-runner-capabilities-"));
  database = openDatabase(join(dir, "codefactory.db"));
});

afterEach(async () => {
  await hub?.close();
  hub = undefined;
  for (const runner of runners.splice(0)) await runner.close();
  database.close();
  await removeTree(dir);
});

/** The home runner's port, connected to a runner whose welcome adds `said` to its capabilities. */
async function homePort(said: Partial<RunnerCapabilities>) {
  const runner = await startFakeRunner(dir, "r-home", said);
  runners.push(runner);
  hub = new RunnerHub({ db: database.db, store: new EventStore(database.db), onStream: () => {} });
  const client = hub.add({
    id: HOME_RUNNER_ID,
    backend: "local",
    home: true,
    dir,
    lockFile: runner.lockFile,
    launch: null,
  });
  const port = hub.home();
  // Before any welcome there is nothing to go on, and that reads as "can't".
  expect(port.capabilities?.()).toBeNull();
  expect(resetKeepsCommits(port)).toBe(false);
  await client.start();
  return port;
}

describe("a runner's capabilities", () => {
  it("are kept from its welcome: a runner that says its reset drops no commit may be reset", async () => {
    const port = await homePort({ resetKeepsCommits: true });
    expect(port.capabilities?.()).toMatchObject({ git: true, resetKeepsCommits: true });
    expect(resetKeepsCommits(port)).toBe(true);
  });

  it("read as missing when its welcome doesn't say: an earlier runner is sent no reset", async () => {
    const port = await homePort({});
    expect(port.isConnected()).toBe(true);
    expect(port.capabilities?.()).toMatchObject({ git: true });
    expect(resetKeepsCommits(port)).toBe(false);
  });

  it("read as missing on a port that can't say, and when it says no", async () => {
    const port = await homePort({ resetKeepsCommits: false });
    expect(resetKeepsCommits(port)).toBe(false);
    const { capabilities: _none, ...silent } = port;
    expect(resetKeepsCommits(silent)).toBe(false);
  });
});
