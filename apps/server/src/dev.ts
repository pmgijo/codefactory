/**
 * Development entry (`pnpm dev`): data in `<repo>/.codefactory-dev`, fixed port 4318, the Fake
 * provider enabled, and the Vite dev server allowed as an origin.
 */
import { resolve } from "node:path";
import { ensureHome } from "./paths";
import { startServer } from "./server";
import { ensureInstallToken } from "./token";

const home =
  process.env.CODEFACTORY_HOME ?? resolve(import.meta.dirname, "../../../.codefactory-dev");
const port = Number(process.env.CODEFACTORY_PORT ?? 4318);
const token = ensureInstallToken(ensureHome(home).token);

const server = await startServer({
  port,
  dataDir: home,
  token,
  enableFakeProvider: true,
  allowedOrigins: ["http://localhost:5173", "http://127.0.0.1:5173"],
  log: (m) => console.log(`[codefactory] ${m}`),
});
console.log(`[codefactory] UI (vite): http://localhost:5173   API: ${server.url}`);

// Ctrl+C (SIGINT) in dev stops everything: the server, and the runner with what it started
// (agents, shells, dev servers). SIGTERM, which `node --watch` sends to restart after an edit,
// keeps the runner so sessions carry on. A second signal exits at once if stopping hangs.
let stopping = false;
const stop = (stopRunner: boolean) => {
  if (stopping) process.exit(1);
  stopping = true;
  if (stopRunner) console.log("[codefactory] stopping (press Ctrl+C again to exit now)");
  void server.close({ stopRunner }).then(() => process.exit(0));
};
process.on("SIGINT", () => stop(true));
process.on("SIGTERM", () => stop(false));
