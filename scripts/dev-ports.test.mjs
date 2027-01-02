import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { nextFree, runningServer } from "./dev-ports.mjs";

const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Something listening on a port the system picked. */
async function listen() {
  const server = createServer((_, res) => res.end("{}"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

it("moves past a port that is taken", async () => {
  const taken = await listen();
  expect(await nextFree(taken)).toBeGreaterThan(taken);
});

it("finds the server already using a data folder, and ignores a stale record", async () => {
  const home = mkdtempSync(join(tmpdir(), "dev-ports-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  expect(await runningServer(home)).toBeUndefined();
  const port = await listen();
  const record = (pid) => writeFileSync(join(home, "server.json"), JSON.stringify({ pid, port }));
  record(process.pid);
  expect(await runningServer(home)).toBe(port);
  record(2 ** 30);
  expect(await runningServer(home)).toBeUndefined();
});
