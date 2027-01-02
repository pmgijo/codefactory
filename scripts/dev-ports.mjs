/**
 * The ports `pnpm dev` uses. Each folder keeps its own data, so copies in different folders can run
 * at once: when another program (often another copy) holds a usual port, the next free one is used.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

export const SERVER_PORT = 4318;
export const WEB_PORT = 5173;
const TRIES = 50;

/** Whether nothing listens on `port`, on IPv4 or IPv6 loopback (Vite may take either). */
export async function isFree(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    const taken = await new Promise((resolve) => {
      const probe = createServer();
      // A machine without IPv6 (or with it turned off) has no `::1` to be taken.
      probe.once("error", (error) =>
        resolve(error.code !== "EADDRNOTAVAIL" && error.code !== "EAFNOSUPPORT"),
      );
      probe.listen({ port, host, exclusive: true }, () => probe.close(() => resolve(false)));
    });
    if (taken) return false;
  }
  return true;
}

/** `usual`, or the next free port after it. */
export async function nextFree(usual) {
  for (let port = usual; port < usual + TRIES; port++) if (await isFree(port)) return port;
  throw new Error(`No free port from ${usual} to ${usual + TRIES - 1}.`);
}

/** The port of the server already using this data folder, or undefined. */
export async function runningServer(home) {
  try {
    const { pid, port } = JSON.parse(readFileSync(join(home, "server.json"), "utf8"));
    process.kill(pid, 0);
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? port : undefined;
  } catch {
    return undefined;
  }
}
