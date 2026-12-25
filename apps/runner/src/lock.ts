import { readFileSync, rmSync } from "node:fs";
import { RunnerLock } from "@codefactory/contracts";
import type { ProcessRow } from "./process/inside";
import { processTable } from "./process/table";
import { isAlive, killTreeAndOrphans, type TreeOps, waitForExit } from "./process/tree";

/** Lock files owned by runners in this process (several embedded runners in tests). */
const activeLocks = new Set<string>();

export function readLock(lockFile: string): RunnerLock | undefined {
  try {
    const parsed = RunnerLock.safeParse(JSON.parse(readFileSync(lockFile, "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Liveness check beyond "the pid exists": the runner answers `/health` with its token.
 * Guards against pid reuse after a crash left a stale lock file.
 */
export async function probeRunner(lock: RunnerLock, timeoutMs = 3_000): Promise<boolean> {
  if (!isAlive(lock.pid)) return false;
  try {
    const res = await fetch(`http://127.0.0.1:${lock.port}/health`, {
      headers: { authorization: `Bearer ${lock.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** How much earlier than a lock's `startedAt` its runner may be reported to start (Linux rounds to seconds). */
const START_SLACK_MS = 2_000;

/** True when `line` passes `home` as a whole argument (quoted or not), never as part of a longer path. */
function passesHome(line: string, home: string): boolean {
  for (let at = line.indexOf(home); at !== -1; at = line.indexOf(home, at + 1)) {
    const before = line[at - 1] ?? " ";
    const after = line[at + home.length] ?? " ";
    if (/[\s"'=]/.test(before) && /[\s"']/.test(after)) return true;
  }
  return false;
}

/**
 * True when `row` is the runner that wrote `lock` for `home`: it runs with `home` as an argument
 * and started before the lock was written. A process started later only reused the pid of a
 * runner that crashed, and must never be stopped in its place.
 */
export function isLockOwner(row: ProcessRow | undefined, lock: RunnerLock, home: string): boolean {
  if (row?.pid !== lock.pid || row.startedAt === null || row.commandLine === null) return false;
  const written = Date.parse(lock.startedAt);
  return row.startedAt <= written + START_SLACK_MS && passesHome(row.commandLine, home);
}

/** The runner's entry on a command line: the bundle's `runner.js` or the monorepo's source. */
const RUNNER_ENTRY = /(?:^|[\s"'\\/])(?:runner\.js|runner[\\/]src[\\/]main\.ts)(?=[\s"']|$)/;

/**
 * True when `row` is another runner for `home` that the lock doesn't name: a runner that was
 * replaced but never stopped (its lock check couldn't run, or its close hung). Servers find
 * runners only through the lock, so nothing can reach it again. It must run CodeFactory's runner
 * entry with `home` as an argument, so no other process is ever taken for one.
 */
export function isStrayRunner(
  row: ProcessRow,
  home: string,
  self: number,
  lockPid: number | undefined,
): boolean {
  if (row.pid === self || row.pid === lockPid || row.commandLine === null) return false;
  return RUNNER_ENTRY.test(row.commandLine) && passesHome(row.commandLine, home);
}

export interface SingleInstanceOptions {
  /** The home the lock belongs to: a runner to stop must have it on its command line. */
  home: string;
  log?: (message: string) => void;
  /** Tests: whether the lock's runner answers (default: its `/health`, 10 s). */
  probe?: (lock: RunnerLock) => Promise<boolean>;
  /** Tests: when this runner's process started (default: from its uptime). */
  startedAt?: number;
  /** Tests: the process table (default: the system's). */
  table?: () => Promise<ProcessRow[]>;
  /** Tests: how processes are checked and ended (default: the system's). */
  ops?: TreeOps;
}

/**
 * Throw when another live runner owns this home; claim the lock for this process. A runner that
 * holds the lock but doesn't answer (hung or stuck busy, #588) is stopped with its process tree
 * first, so two runners never host the same sessions and worktrees.
 */
export async function assertSingleInstance(
  lockFile: string,
  opts: SingleInstanceOptions,
): Promise<void> {
  if (activeLocks.has(lockFile)) throw new Error("Another runner is already running for this home");
  const alive = opts.ops?.isAlive ?? isAlive;
  const lock = readLock(lockFile);
  if (lock && lock.pid !== process.pid && alive(lock.pid)) {
    // Longer than the server's probe: a runner that is only slow keeps its sessions.
    const answers = await (opts.probe ?? ((l: RunnerLock) => probeRunner(l, 10_000)))(lock);
    if (answers) {
      throw new Error(`Another runner (pid ${lock.pid}) is already running for this home`);
    }
    const rows = await (opts.table ?? processTable)().catch(() => [] as ProcessRow[]);
    const row = rows.find((r) => r.pid === lock.pid);
    if (row && row.startedAt !== null && isLockOwner(row, lock, opts.home)) {
      opts.log?.(`runner pid ${lock.pid} holds the lock but does not answer; stopping it`);
      // Its own start time tells its processes from those an earlier owner of the pid started
      // (Windows keeps a dead parent's pid on its children, and reuses pids; #615).
      await killTreeAndOrphans(
        lock.pid,
        { startedAt: row.startedAt },
        { graceMs: 5_000, ops: opts.ops },
      );
      await waitForExit(lock.pid, 5_000, alive);
    }
  }
  await stopStrayRunners(lock?.pid, opts);
  activeLocks.add(lockFile);
}

/** Stop the runners for this home that no lock names (`isStrayRunner`), with what they started. */
async function stopStrayRunners(lockPid: number | undefined, opts: SingleInstanceOptions) {
  const alive = opts.ops?.isAlive ?? isAlive;
  const rows = await (opts.table ?? processTable)().catch(() => [] as ProcessRow[]);
  // Only runners older than this one: two starting at once must not stop each other.
  const startedAt = opts.startedAt ?? Date.now() - process.uptime() * 1000;
  for (const row of rows) {
    if (row.startedAt === null || row.startedAt >= startedAt) continue;
    if (!isStrayRunner(row, opts.home, process.pid, lockPid)) continue;
    opts.log?.(`runner pid ${row.pid} was replaced but still runs; stopping it`);
    await killTreeAndOrphans(
      row.pid,
      { startedAt: row.startedAt },
      { graceMs: 5_000, ops: opts.ops },
    );
    await waitForExit(row.pid, 5_000, alive);
  }
}

/** Remove the lock file if it still belongs to this process. */
export function removeOwnLock(lockFile: string): void {
  activeLocks.delete(lockFile);
  const current = readLock(lockFile);
  if (current?.pid === process.pid) rmSync(lockFile, { force: true });
}
