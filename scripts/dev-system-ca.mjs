import { spawn } from "node:child_process";

const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error("Run this script with pnpm dev.");
  process.exit(1);
}

const child = spawn(
  process.execPath,
  [
    pnpm,
    "--parallel",
    "--filter",
    "@codefactory/server",
    "--filter",
    "@codefactory/web",
    "run",
    "dev",
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, "--use-system-ca"].filter(Boolean).join(" "),
      NODE_USE_ENV_PROXY: "1",
    },
  },
);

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
