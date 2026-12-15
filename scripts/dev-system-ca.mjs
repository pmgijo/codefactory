import { spawn } from "node:child_process";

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

const child = spawn(isScript ? process.execPath : pnpm, isScript ? [pnpm, ...pnpmArgs] : pnpmArgs, {
  stdio: "inherit",
  env: {
    ...process.env,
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
