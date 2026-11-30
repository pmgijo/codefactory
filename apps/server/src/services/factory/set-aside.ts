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
interface ResetAnswer {
  head: string;
  changed: boolean;
  checkpoint?: { ref: string; commit: string };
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
    at: ctx.now().toISOString(),
  };
  ctx.store.updateItem(item.id, (i) => ({ ...i, setAside }), { touch: false });
}

const WHY: Record<FactorySetAsideFor, string> = {
  review: "a review that had to see the pull request's head as it is",
  gates: "the pull request gates, which run on the pull request's head",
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
  ];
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
