/**
 * Runner process entry. Started detached by the server:
 *   node main.js --home <dir> [--fake] [--fake-delay-ms <n>] [--no-builtin] [--deps <dir>] [--replay <fixture.json>] [--mcp-upstream <url>]
 *     [--backend <local|docker|upstash-box>]
 */
import { parseArgs } from "node:util";
import { RunnerBackendId } from "@codefactory/contracts";
import { startRunner } from "./runner";

const { values } = parseArgs({
  options: {
    home: { type: "string" },
    fake: { type: "boolean", default: false },
    /** Delay between the Fake provider's streamed events in ms (tests pass 0). */
    "fake-delay-ms": { type: "string" },
    /** Skip the real Claude Code / Codex adapters (tests that only use Fake or Replay). */
    "no-builtin": { type: "boolean", default: false },
    /** Where on-demand dependencies (the Claude Agent SDK) live; default `<home>/deps`. */
    deps: { type: "string" },
    /** Serve a recorded fixture as the `replay` provider (repeatable). */
    replay: { type: "string", multiple: true },
    "mcp-upstream": { type: "string" },
    /** Where this runner runs (a sandbox backend starts it with its own id). Default `local`. */
    backend: { type: "string" },
  },
  allowPositionals: false,
});

const home = values.home ?? process.env.CODEFACTORY_HOME;
if (!home) {
  console.error("codefactory runner: --home or CODEFACTORY_HOME is required");
  process.exit(2);
}
const backend = RunnerBackendId.safeParse(values.backend ?? "local");
if (!backend.success) {
  console.error(`codefactory runner: unknown --backend "${values.backend}"`);
  process.exit(2);
}

const fakeDelayMs =
  values["fake-delay-ms"] === undefined ? undefined : Number(values["fake-delay-ms"]);
if (fakeDelayMs !== undefined && !(Number.isInteger(fakeDelayMs) && fakeDelayMs >= 0)) {
  console.error(`codefactory runner: --fake-delay-ms must be a whole number of ms`);
  process.exit(2);
}

const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);

try {
  const runner = await startRunner({
    home,
    backend: backend.data,
    enableFakeProvider: values.fake,
    fakeDelayMs,
    builtinProviders: !values["no-builtin"],
    ...(values.deps ? { depsDir: values.deps } : {}),
    replayFixtures: values.replay,
    mcpUpstreamUrl: values["mcp-upstream"],
    sweepDescendants: true,
    log,
    onShutdown: (exitCode) => process.exit(exitCode),
  });
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      log(`runner: received ${signal}`);
      // Backstop (#588): exit even if shutdown hangs.
      setTimeout(() => process.exit(1), 60_000).unref();
      void runner.close().then(
        () => process.exit(0),
        (error: unknown) => {
          log(`runner shutdown failed: ${String(error)}`);
          process.exit(1);
        },
      );
    });
  }
} catch (error) {
  log(`failed to start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
