import type { FactoryItem, FactorySetAside, FactorySetAsideFor } from "@codefactory/contracts";
import type { FactoryContext } from "./context";

/**
 * What a reset of the work's worktree moved aside (§10.1, One worktree per piece of work). The
 * runner takes a checkpoint before it resets, so the files that were in the worktree, the
 * uncommitted ones included, are kept under that checkpoint. The item records it
 * (`FactoryItem.setAside`) until the work's agent has been told: its next brief names the
 * checkpoint, so the agent can look at what was there and take back what it still needs.
 */

/** What `workspace.reset` answers, as far as this needs it. */
export interface ResetAnswer {
  head: string;
  changed: boolean;
  checkpoint?: { ref: string; commit: string };
  relation?: "same" | "behind" | "ahead" | "diverged";
  ahead?: number;
  setAside?: { ref: string; commit: string };
}

/**
 * What a reset asked to lose no commit did (`keepCommitsAs`):
 * - `reset`: the worktree is at the commit asked for (it was there, or behind it, or it had
 *   diverged and its commit was kept under a ref first);
 * - `ahead`: it has `count` commits that were never pushed, and nothing was touched;
 * - `unknown`: the answer doesn't say how the worktree stood. A runner from before the option
 *   resets without looking, so this is never taken as safe.
 */
export type ResetOutcome =
  | { kind: "reset" }
  | { kind: "ahead"; count: number }
  | { kind: "unknown" };

/** Read a reset's answer (`ResetOutcome`). */
export function resetOutcome(reset: ResetAnswer): ResetOutcome {
  if (reset.relation === undefined) return { kind: "unknown" };
  if (reset.relation === "ahead") return { kind: "ahead", count: reset.ahead ?? 1 };
  // Diverged without the ref that keeps its commit is not a reset to rely on.
  if (reset.relation === "diverged" && !reset.setAside) return { kind: "unknown" };
  return { kind: "reset" };
}

/** The name a reset keeps an item's commits under: `refs/codefactory/set-aside/<this>/<n>`. */
export function keepCommitsName(item: Pick<FactoryItem, "id">): string {
  return item.id;
}

/**
 * Record what a reset moved aside. Nothing is recorded when it changed nothing (`whenNeeded`
 * found the worktree where it should be). A later reset before the agent was told replaces the
 * record: its checkpoint holds what was there then, and the earlier one stays in the session's
 * checkpoints.
 */
export function recordSetAside(
  ctx: FactoryContext,
  item: FactoryItem,
  reset: ResetAnswer,
  why: FactorySetAsideFor,
): void {
  const cp = reset.checkpoint;
  if (!reset.changed || !cp) return;
  const setAside: FactorySetAside = {
    ref: cp.ref,
    commit: cp.commit,
    head: reset.head,
    for: why,
    // It had diverged: the ref that keeps the commits it was at.
    ...(reset.setAside ? { commits: reset.setAside } : {}),
    at: ctx.now().toISOString(),
  };
  ctx.store.updateItem(item.id, (i) => ({ ...i, setAside }), { touch: false });
}

const WHY: Record<FactorySetAsideFor, string> = {
  review: "a review that had to see the pull request's head as it is",
  gates: "the pull request gates, which run on the pull request's head",
  takeover: "the agent that took the pull request over, which starts from its head",
};

/**
 * The lines an agent's brief gets when its worktree was reset since its last turn: where its
 * files went and how to look at them. Empty when nothing was set aside.
 */
export function setAsideLines(item: Pick<FactoryItem, "setAside">): string[] {
  const a = item.setAside;
  if (!a) return [];
  return [
    "",
    `**Your worktree was reset** to \`${a.head.slice(0, 12)}\` for ${WHY[a.for]}. Everything that was in it before, uncommitted and untracked files included, is kept in the checkpoint \`${a.ref}\` (commit \`${a.commit.slice(0, 12)}\`).`,
    `See what that was with \`git diff HEAD ${a.ref}\`, and take a file back with \`git restore --source=${a.ref} -- <path>\`. Take back only what this work still needs.`,
    ...(a.commits
      ? [
          `**Your worktree had commits the pull request didn't have.** They are kept, as commits, under \`${a.commits.ref}\` (\`${a.commits.commit.slice(0, 12)}\`). See them with \`git log HEAD..${a.commits.ref}\`, and bring one back with \`git cherry-pick <commit>\`. If this work still needs them, bring them back and push.`,
        ]
      : []),
  ];
}

/**
 * The message to an agent whose worktree has commits it never pushed, when the pull request's
 * head is needed there: nothing was reset, and it is asked to push. `count` commits ahead.
 */
export function pushUnpushedPrompt(
  item: Pick<FactoryItem, "pr">,
  count: number,
  why: FactorySetAsideFor,
): string {
  const n = `${count} commit${count === 1 ? "" : "s"}`;
  const pr = item.pr ? ` #${item.pr.number}` : "";
  return [
    `**Push your commits**: your worktree has ${n} that ${count === 1 ? "is" : "are"} not on your pull request${pr}. CodeFactory needs the pull request's head in this worktree for ${WHY[why]}, and it won't reset over commits that were never pushed.`,
    "Push them with `create_pull_request` (it updates the same pull request). If the pull request has commits you don't have, fetch and rebase onto them first. If they shouldn't be pushed, remove them from the branch yourself. Change nothing else.",
  ].join("\n");
}

/** The item's brief `text` with what was set aside, if anything. */
export function withSetAside(item: Pick<FactoryItem, "setAside">, text: string): string {
  return [text, ...setAsideLines(item)].join("\n");
}

/** The agent was told: the record is cleared. Kept when another reset replaced it meanwhile. */
export function toldSetAside(ctx: FactoryContext, item: FactoryItem): void {
  const told = item.setAside;
  if (!told) return;
  ctx.store.updateItem(
    item.id,
    (i) => (i.setAside?.ref === told.ref ? { ...i, setAside: null } : i),
    { touch: false },
  );
}
