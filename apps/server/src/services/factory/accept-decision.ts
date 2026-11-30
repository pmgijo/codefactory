import {
  type AcceptRecord,
  type FactoryAcceptanceDecisionRequest,
  type FactoryItem,
  type FactoryPlan,
  unconfirmedCriteria,
} from "@codefactory/contracts";
import { badRequest, conflict, notFound } from "../errors";
import type { FactoryContext } from "./context";

/**
 * Accept's person (§10.1 Accept, `accept.ts`): their decision on criteria the reviewer couldn't
 * verify, and the inbox item that asks for it.
 */

const ACCEPT_INBOX = "inbox:factory-accept:";

/** The inbox item about an item's Accept. */
export const acceptInboxId = (itemId: string) => `${ACCEPT_INBOX}${itemId}`;

/** The item's plan with its Accept changed by `patch` (a fresh Accept when it has none). */
export function withAccept(item: FactoryItem, patch: Partial<NonNullable<FactoryPlan["accept"]>>) {
  const plan = item.plan as FactoryPlan;
  const accept = plan.accept ?? {
    state: "asked" as const,
    askedAt: null,
    head: null,
    submittedAt: null,
    summary: null,
    criteria: [],
  };
  return { ...plan, accept: { ...accept, ...patch } };
}

/**
 * A person's decision on Accept's unverifiable criteria (`POST .../acceptance`): confirm them, or
 * ask for a fix part (with what it must do). The loop acts on it on its next pass.
 */
export function decideAcceptance(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  req: FactoryAcceptanceDecisionRequest,
): FactoryItem {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  const accept = item.plan?.accept;
  const open = unconfirmedCriteria(accept);
  if (item.stage !== "verifying" || accept?.state !== "waiting" || open.length === 0) {
    throw conflict(`Item ${itemId} has no criteria waiting for you`, "acceptance_not_waiting");
  }
  const named = new Set(req.criteria?.length ? req.criteria : open.map((c) => c.id));
  for (const id of named) {
    if (!open.some((c) => c.id === id)) {
      throw badRequest(`\`${id}\` doesn't wait for you`, "unknown_criterion");
    }
  }
  const at = ctx.now().toISOString();
  const criteria = (accept?.criteria ?? []).map((c): AcceptRecord => {
    if (!named.has(c.id)) return c;
    if (req.decision === "confirm") return { ...c, confirmedAt: at };
    return { ...c, verdict: "not_met", evidence: `A person asked for a fix: ${req.note}` };
  });
  const updated = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    plan: withAccept(i, { state: "asked", criteria }),
  }));
  if (unconfirmedCriteria(updated.plan?.accept).length === 0 || req.decision === "fix") {
    closeAcceptInbox(
      ctx,
      item.id,
      req.decision === "fix" ? "A fix part was asked for" : "Confirmed",
    );
  }
  return updated;
}

export function closeAcceptInbox(ctx: FactoryContext, itemId: string, note: string): void {
  const open = ctx.inbox.find(acceptInboxId(itemId));
  if (open?.status === "open") ctx.inbox.close(open, "resolved", { note });
}

/** Resolve Accept's inbox items whose item no longer waits on a person. Each tick. */
export function settleAcceptInbox(ctx: FactoryContext, projectId: string): void {
  for (const open of ctx.inbox.list({ projectId })) {
    if (!open.id.startsWith(ACCEPT_INBOX) || open.kind !== "acceptance") continue;
    const item = ctx.store.item(open.id.slice(ACCEPT_INBOX.length));
    if (item?.stage === "verifying" && item.plan?.accept?.state === "waiting") continue;
    ctx.inbox.close(open, "resolved", { note: "Nothing waits on Accept any more" });
  }
}
