import { type FactoryItem, FactoryItemStage, jiraKeyOf } from "@codefactory/contracts";
import type { FactoryContext } from "./context";

/**
 * Factory work stays in the factory (§10.1). The factory links only an item's own builder and
 * reviewer to it, so a session the Assistant starts on its own for the same work (to "validate" or
 * redo a stopped item in another worktree) never reaches the item: its status, pull request and
 * gates stay unseen, and the item stays stopped. `start_session` refuses such a session and points
 * to `factory_retry_item`, unless the user asked for it in this turn.
 */

/** Stages of work that is over: a session for the same work is new work, not this item's. */
const DONE: FactoryItemStage[] = ["merged", "rejected", "ignored", "reverted"];

/**
 * The factory item a session the PM would start is for, or null: one not yet over whose work key
 * is the session's, or whose brief names the item's branch (its builder's, now or before) or its
 * Jira task.
 */
export function factoryItemFor(
  ctx: FactoryContext,
  projectId: string,
  workKey: string | undefined,
  brief: string,
): FactoryItem | null {
  const stages = FactoryItemStage.options.filter((s) => !DONE.includes(s));
  for (const item of ctx.store.items(projectId, stages)) {
    if (workKey && item.workKey === workKey) return item;
    const jira = jiraKeyOf(item.workKey);
    if (jira && new RegExp(`\\b${jira}\\b`).test(brief)) return item;
    const ids = [item.builderSessionId, ...item.earlierSessionIds].filter((id): id is string =>
      Boolean(id),
    );
    for (const id of ids) {
      const branch = ctx.repo.find(id)?.session.branch;
      if (branch && brief.includes(branch)) return item;
    }
  }
  return null;
}

/** Why `start_session` refuses a session of its own for factory work. */
export function ownSessionRefusal(item: FactoryItem): string {
  const what = jiraKeyOf(item.workKey) ?? item.workKey;
  return `Not started: "${item.title}" (${what}) is factory work. The factory links only its own builder and reviewer to the item, so a session of yours would never reach it: its result, pull request and gates would stay unseen, and the item would stay stopped. Run it again with factory_retry_item instead; with failover on, it moves to another provider by itself while one can't run. Start a session for it only when the user asks you to.`;
}
