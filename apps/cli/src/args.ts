import { parseArgs } from "node:util";
import { CODEFACTORY_VERSION } from "@codefactory/contracts";

export const DEFAULT_PORT = 4317;

export const HELP = `codefactory ${CODEFACTORY_VERSION}: a local-first harness for coding agents

Usage:
  codefactory [options]      Start CodeFactory and open it in the browser
  codefactory doctor         Check the installation (--install: add Claude Code support now)
  codefactory update         Install the latest version and switch to it (--rollback: go back)
  codefactory stop           Stop the server and the runner
  codefactory tray           Put CodeFactory in the Windows tray (status, pop-ups, Start and Stop)
  codefactory setup-machine  Set up this Windows machine on a corporate network (WSL, proxy, certificates)
  codefactory runner-link    Connect stdin/stdout to the runner in --home (run by the server
                         inside a sandbox; stdout carries only protocol frames)
  codefactory egress-proxy   The allow-list proxy of a restricted Docker sandbox (run by the
                         server in a container of its own)

Options:
  --port <n>     Port to listen on (default ${DEFAULT_PORT})
  --home <dir>   Data directory (default ~/.codefactory, or CODEFACTORY_HOME)
  --no-open      Do not open the browser
  -v, --version  Print the version
  -h, --help     Show this help
`;

/** The command line; throws on an unknown option. */
export function parseCli(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: "string" },
      home: { type: "string" },
      "no-open": { type: "boolean", default: false },
      install: { type: "boolean", default: false },
      rollback: { type: "boolean", default: false },
      version: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
}

export type ParsedCli = ReturnType<typeof parseCli>;
