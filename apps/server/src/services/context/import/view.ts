import {
  type ContextImport,
  type ContextImportBudget,
  type ContextImportList,
  type ContextImportSpend,
  type ContextImportView,
  contextImportNeeds,
} from "@codefactory/contracts";
import type { LedgerTurn } from "../../factory/item-cost";
import { type ImportContext, importInbox } from "./context";
import { slotKeyOfWorkKey } from "./sessions";

/**
 * What a site import cost and what of it waits on a person (§12.7), read when asked: spend comes
 * from the usage ledger and drafts from the drafts folder, so neither is stored with the import.
 */

const NO_SPEND: ContextImportSpend = { usd: 0, tokens: 0, turns: 0, unpricedTurns: 0 };

const tokensOf = (t: LedgerTurn) =>
  t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;

function sum(turns: readonly LedgerTurn[]): ContextImportSpend {
  let usd = 0;
  let tokens = 0;
  let unpricedTurns = 0;
  for (const t of turns) {
    usd += t.costUsd;
    tokens += tokensOf(t);
    if (t.costSource === "unpriced" && tokensOf(t) > 0) unpricedTurns++;
  }
  return { usd: Math.round(usd * 10_000) / 10_000, tokens, turns: turns.length, unpricedTurns };
}

/** Everything the import's sessions spent so far. */
export function spendOf(ctx: Pick<ImportContext, "turnsOf">, imp: ContextImport) {
  if (imp.sessionIds.length === 0) return NO_SPEND;
  return sum(ctx.turnsOf(new Set(imp.sessionIds)));
}

/** Why the spend reached the budget ("$3.02 of $3.00"), or null while it is under it. */
export function budgetReached(
  spend: Pick<ContextImportSpend, "usd" | "tokens">,
  budget: ContextImportBudget,
): string | null {
  if (budget.usd !== undefined && spend.usd >= budget.usd) {
    return `$${spend.usd.toFixed(2)} of $${budget.usd.toFixed(2)}`;
  }
  if (budget.tokens !== undefined && spend.tokens >= budget.tokens) {
    const n = (v: number) => v.toLocaleString("en-US");
    return `${n(spend.tokens)} of ${n(budget.tokens)} tokens`;
  }
  return null;
}

/** Slugs of the project's drafts still under To review. */
export function pendingSlugs(ctx: Pick<ImportContext, "drafts">, projectId: string): Set<string> {
  try {
    return new Set(ctx.drafts.list(projectId).drafts.map((d) => d.slug));
  } catch {
    return new Set();
  }
}

export function importView(ctx: ImportContext, imp: ContextImport): ContextImportView {
  const turns = imp.sessionIds.length > 0 ? ctx.turnsOf(new Set(imp.sessionIds)) : [];
  // Each session's slot, from its work key: a slot can have had more than one session.
  const slotOf = new Map<string, string>();
  // An empty id filter would list every session.
  const own = imp.sessionIds.length > 0 ? ctx.repo.list({ ids: imp.sessionIds }) : [];
  for (const s of own) {
    const key = slotKeyOfWorkKey(s.workKey);
    if (key) slotOf.set(s.id, key);
  }
  const bySlot = new Map<string, LedgerTurn[]>();
  for (const t of turns) {
    const key = slotOf.get(t.sessionId) ?? "";
    // `write:t3` and `check:t3` are both topic t3's.
    const slot = key.includes(":") ? (key.split(":")[1] ?? key) : key;
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), t]);
  }
  const pending = pendingSlugs(ctx, imp.projectId);
  return {
    import: imp,
    spend: {
      total: sum(turns),
      collect: sum(bySlot.get("collect") ?? []),
      plan: sum(bySlot.get("plan") ?? []),
      topics: Object.fromEntries(imp.topics.map((t) => [t.id, sum(bySlot.get(t.id) ?? [])])),
    },
    pendingDrafts: imp.topics
      .filter((t) => t.stage === "review" && t.decision === null && pending.has(t.slug))
      .map((t) => t.slug),
  };
}

export function importList(ctx: ImportContext, projectId: string): ContextImportList {
  const pending = pendingSlugs(ctx, projectId);
  return {
    imports: ctx.store.list(projectId).map((imp) => ({
      id: imp.id,
      host: imp.host,
      url: imp.request.url,
      state: imp.state,
      reason: imp.reason,
      pages: imp.pages.length,
      topics: imp.topics.length,
      needsYou: contextImportNeeds(imp, pending).total,
      createdAt: imp.createdAt,
      updatedAt: imp.updatedAt,
    })),
  };
}

/** The reason a person's own stop records; such a stop raises nothing in the inbox. */
export const STOPPED_BY_YOU = "Stopped by you";

/**
 * Keep the import's one inbox item in step with what waits on a person: a failed or
 * budget-stopped import, or a finished one with drafts to review. Closed once nothing waits.
 */
export function refreshInbox(ctx: ImportContext, imp: ContextImport): void {
  const needs = contextImportNeeds(imp, pendingSlugs(ctx, imp.projectId));
  const where = "Open it from the project's Context page.";
  if (imp.state === "failed") {
    importInbox(ctx, imp, {
      kind: "run_failed",
      notify: "failure",
      priority: "high",
      title: `Context import of ${imp.host} failed`,
      body: `${imp.reason ?? "It could not continue"}. ${where} Resume it once the cause is fixed.`,
    });
  } else if (imp.state === "stopped" && imp.reason !== STOPPED_BY_YOU) {
    importInbox(ctx, imp, {
      kind: "message",
      notify: "needs_you",
      priority: "high",
      title: `Context import of ${imp.host} stopped`,
      body: `${imp.reason ?? "It stopped"}. ${where} Resume it with a higher budget, or leave it.`,
    });
  } else if (imp.state === "finished" && needs.toReview + needs.failedTopics > 0) {
    const parts = [
      needs.toReview > 0
        ? `${needs.toReview} ${needs.toReview === 1 ? "draft" : "drafts"} to review`
        : null,
      needs.checkFailed > 0 ? `${needs.checkFailed} of them failed their check` : null,
      needs.failedTopics > 0
        ? `${needs.failedTopics} ${needs.failedTopics === 1 ? "topic" : "topics"} without a draft`
        : null,
    ].filter(Boolean);
    importInbox(ctx, imp, {
      kind: "message",
      notify: "needs_you",
      priority: "normal",
      title: `Context import of ${imp.host}: ${parts[0]}`,
      body: `${parts.join(", ")}. ${where} Nothing reaches the library or any agent until you approve it.`,
    });
  } else {
    importInbox(ctx, imp, null);
  }
}
