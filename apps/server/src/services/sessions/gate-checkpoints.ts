import type { Session } from "@codefactory/contracts";
import type { RunnerPort } from "../runner-port";

/** How long the runner gets to list a session's checkpoints, or say what changed since one. */
const CHECKPOINT_TIMEOUT_MS = 60_000;

/** Where a session's worktree stands against its last check run. */
export interface WorktreeStanding {
  /** The latest turn checkpoint; null when there is none to compare with. */
  checkpoint: number | null;
  /** The worktree is as the last check run found it. */
  unchanged: boolean;
}

/**
 * Compare a session's worktree with the checkpoint its last check run covered (§9 Gates).
 * `unchanged` is false whenever that can't be told (no run yet, no git, checkpoints off, a runner
 * that can't say), so the checks then run. Never throws.
 */
export async function worktreeStanding(
  runner: RunnerPort,
  session: Session,
  log?: (message: string) => void,
): Promise<WorktreeStanding> {
  try {
    const { checkpoints } = await runner.request(
      { name: "checkpoint.list", cwd: session.cwd, sessionId: session.id, settled: true },
      CHECKPOINT_TIMEOUT_MS,
    );
    const checkpoint = checkpoints.at(-1)?.index ?? null;
    const covered = session.checks?.lastRun?.checkpoint;
    if (covered === undefined || checkpoint === null) return { checkpoint, unchanged: false };
    if (!checkpoints.some((c) => c.index === covered)) return { checkpoint, unchanged: false };
    // Against the working tree itself, so a change made since the turn ended counts too.
    const { files } = await runner.request(
      { name: "checkpoint.diff", cwd: session.cwd, sessionId: session.id, from: covered },
      CHECKPOINT_TIMEOUT_MS,
    );
    return { checkpoint, unchanged: files.length === 0 };
  } catch (error) {
    log?.(`checks for ${session.id}: checkpoints: ${(error as Error).message}`);
    return { checkpoint: null, unchanged: false };
  }
}
