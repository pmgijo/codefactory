import type { FactoryItem } from "@codefactory/contracts";
import type { FactoryContext } from "./context";
import { stuckDecisionId, stuckInboxId } from "./stuck";

/**
 * Work stopped for a person starts no agent (§10.1, Truly stuck). A failed item that is stuck
 * waits for that person: no rebase request, no integrator and no rebuild, in the pass that
 * stopped it or any later one. The person acts by retrying it (which moves it on, so it is no
 * longer stuck) or by closing its inbox item, or its recorded decision in a dark factory: the
 * factory then looks after its pull request again.
 *
 * An escalated item is not held: its pull request is kept free of conflicts until a person
 * merges or closes it.
 */
export function heldForPerson(ctx: FactoryContext, item: FactoryItem): boolean {
  if (item.stage !== "failed" || item.failureKind !== "stuck") return false;
  const raised = [stuckInboxId(item.id), stuckDecisionId(item.id)]
    .map((id) => ctx.inbox.find(id))
    .filter((i) => i !== undefined);
  // The factory closes these itself only as the item moves on, which ends the stop anyway: one
  // closed while the item is still stuck was closed by a person. With none on record (a revert
  // that can't merge is told through the regression's item) only a Retry ends the hold.
  if (raised.length === 0) return true;
  return raised.some((i) => i.status === "open");
}

/** The note of a held item whose pull request got merge conflicts meanwhile. */
export function heldNote(branch: string): string {
  return `Merge conflicts with ${branch}: nothing is started while this item waits for you. Retry it, or close its inbox item to let the factory resolve them`;
}
