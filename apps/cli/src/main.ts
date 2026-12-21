/**
 * `codefactory` CLI (§16): start the server (which ensures the runner) and open the browser.
 *   codefactory [--port <n>] [--home <dir>] [--no-open]
 *   codefactory doctor [--install]
 *   codefactory update [--rollback]
 *   codefactory stop
 *   codefactory tray
 *   codefactory runner-link [--home <dir>]
 *   codefactory egress-proxy --listen <host:port> --allow <host>... [--upstream <url>]
 *   codefactory setup-machine [--distro <name>] [--clone <url>]... [--dry-run]
 * Loaded by `cli.ts` once the launcher has picked the version to run. Kept light: the server
 * code (`commands.ts`) loads only for the commands that need it, never for `runner-link` or
 * `egress-proxy` (which run inside sandboxes, `docs/remote-runners.md` §5.2).
 */
import {
  CODEFACTORY_VERSION,
  MIN_NODE_VERSION,
  meetsMinNodeVersion,
  RunnerLinkExit,
} from "@codefactory/contracts";
import { HELP, type ParsedCli, parseCli } from "./args";
import { homeFromArgs } from "./launcher";

/**
 * `codefactory runner-link`: splice this process's stdin and stdout to the runner in `home`
 * (`docs/remote-runners.md` §6). Stdout carries only protocol frames; everything else goes to
 * stderr. Exits with a `RunnerLinkExit` code once the link ends.
 */
async function runnerLinkCommand(home: string, extraArgs: boolean): Promise<number> {
  if (extraArgs) {
    console.error("Usage: codefactory runner-link [--home <dir>]");
    return RunnerLinkExit.usage;
  }
  const { runRunnerLink } = await import("@codefactory/runner/link");
  const code = await runRunnerLink({
    home,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  });
  // Every frame written reaches the server before the process exits.
  await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
  return code;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  // The sandbox egress proxy takes options of its own, so it is read before the CLI's.
  if (args[0] === "egress-proxy") {
    const { egressProxyCommand } = await import("./egress-proxy");
    return egressProxyCommand(args.slice(1));
  }
  if (args[0] === "setup-machine") {
    const { setupMachineCommand } = await import("./machine-setup/command");
    return setupMachineCommand(args.slice(1));
  }
  let parsed: ParsedCli;
  try {
    parsed = parseCli(args);
  } catch (error) {
    // A usage error (exit 2), told on stderr: `runner-link`'s stdout is for frames only.
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    console.log(CODEFACTORY_VERSION);
    return 0;
  }
  if (!meetsMinNodeVersion(process.versions.node)) {
    console.error(
      `CodeFactory needs Node.js ${MIN_NODE_VERSION} or newer (found ${process.versions.node}).`,
    );
    return 1;
  }
  if (positionals[0] === "runner-link") {
    return runnerLinkCommand(homeFromArgs(args), positionals.length > 1);
  }
  const { runCommand } = await import("./commands");
  return runCommand(args, parsed);
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
