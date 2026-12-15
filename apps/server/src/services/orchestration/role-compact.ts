import type { Usage } from "@codefactory/contracts";

/**
 * Context, in tokens, from which an Assistant or the orchestrator is compacted before a wake-up
 * for notices. These sessions live for the whole project, and every API call of a turn re-reads
 * the whole conversation, so a turn that only reacts to a PR update can cost tens of millions
 * of tokens once the context has grown to hundreds of thousands (§7.1, *Compaction*).
 */
export const ROLE_COMPACT_TOKENS = 150_000;

/**
 * Whether a role session whose provider last reported `usage` should be compacted before it is
 * woken for notices: its context is at least `ROLE_COMPACT_TOKENS`, or half its window when that
 * is smaller. Never when the provider reported no context size.
 */
export function compactBeforeWake(usage: Usage | null | undefined): boolean {
  const used = usage?.contextTokens;
  if (used === undefined) return false;
  const window = usage?.contextWindow;
  const threshold = window
    ? Math.min(ROLE_COMPACT_TOKENS, Math.floor(window / 2))
    : ROLE_COMPACT_TOKENS;
  return used >= threshold;
}
