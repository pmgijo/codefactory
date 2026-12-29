import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { nextFree, runningServer, SERVER_PORT, WEB_PORT } from "./dev-ports.mjs";

const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error("Run this script with pnpm dev.");
  process.exit(1);
}

// npm_execpath is a JavaScript file for corepack/npm installs, but a native
// binary for the standalone pnpm build (@pnpm/exe), which must run directly.
const isScript = /\.[cm]?js$/.test(pnpm);
const pnpmArgs = [
  "--parallel",
  "--filter",
  "@codefactory/server",
  "--filter",
  "@codefactory/web",
  "run",
  "dev",
];

const home = process.env.CODEFACTORY_HOME ?? resolve(import.meta.dirname, "../.codefactory-dev");
const running = await runningServer(home);
if (running) {
  console.error(
    `CodeFactory is already running from this folder (server on port ${running}). Use that one, or stop it first.`,
  );
  process.exit(1);
}
// A port set by hand is used as it is.
const serverPort = process.env.CODEFACTORY_PORT ?? String(await nextFree(SERVER_PORT));
const webPort = process.env.CODEFACTORY_WEB_PORT ?? String(await nextFree(WEB_PORT));
if (Number(serverPort) !== SERVER_PORT || Number(webPort) !== WEB_PORT) {
  console.log(`Using other ports than usual. Open CodeFactory at http://localhost:${webPort}`);
}

const child = spawn(isScript ? process.execPath : pnpm, isScript ? [pnpm, ...pnpmArgs] : pnpmArgs, {
  stdio: "inherit",
  env: {
    ...process.env,
    CODEFACTORY_PORT: serverPort,
    CODEFACTORY_WEB_PORT: webPort,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, "--use-system-ca"].filter(Boolean).join(" "),
    NODE_USE_ENV_PROXY: "1",
  },
});

child.on("error", (error) => {
  console.error("Could not start the development servers:", error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`Development servers stopped by ${signal}.`);
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
