import {
  type FactoryItem,
  type FactoryMechanicalRequest,
  isMechanical,
  MECHANICAL_LABEL,
  type Session,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import type { FactoryContext } from "./context";
import { pullRequestSections } from "./prompts-clarify";

/**
 * The mechanical mark (§10.1): a person marks a feature with nothing to ask and nothing to plan,
 * on the item before its work starts or with the {@link MECHANICAL_LABEL} label on its issue. It
 * skips Clarify. The label is read when the build starts, only on work the factory already took on:
 * like every label it grants no trust. The analyst hands it back with `needs_clarify`
 * (`pipeline-interview.ts`).
 */

const NOT_STARTED = new Set(["candidate", "backlog"]);

/** Mark an item mechanical, or take the mark off, before its work starts. */
export function setMechanical(
  ctx: FactoryContext,
  projectId: string,
  itemId: string,
  req: FactoryMechanicalRequest,
  login: string | null,
): FactoryItem {
  const item = ctx.store.item(itemId);
  if (!item || item.projectId !== projectId) {
    throw notFound(`No factory item ${itemId}`, "item_not_found");
  }
  if (!NOT_STARTED.has(item.stage)) {
    throw conflict(
      "Its work has started: an item is marked mechanical only before that",
      "item_started",
    );
  }
  if (req.mechanical === isMechanical(item)) return item;
  const at = ctx.now().toISOString();
  return ctx.store.updateItem(item.id, (i) => ({
    ...i,
    mechanical: req.mechanical
      ? { by: "user", login, at, clearedAt: null, clearedReason: null }
      : null,
  }));
}

/**
 * When the build of a feature starts: an issue labelled {@link MECHANICAL_LABEL} marks it, unless
 * it was marked already or the analyst handed a mark back.
 */
export function markFromLabel(ctx: FactoryContext, item: FactoryItem): FactoryItem {
  if (item.type !== "feature" || item.mechanical || !item.issue) return item;
  const labels = ctx.github.issue(item.projectId, item.issue.number)?.labels ?? [];
  if (!labels.some((l) => l.toLowerCase() === MECHANICAL_LABEL)) return item;
  const at = ctx.now().toISOString();
  return ctx.store.updateItem(item.id, (i) => ({
    ...i,
    mechanical: { by: "label", login: null, at, clearedAt: null, clearedReason: null },
  }));
}

/**
 * The sections the server adds to a factory builder's pull request description: its assumptions
 * and its mechanical mark (`pullRequestSections`). Empty for any other session.
 */
export function prSectionsFor(ctx: FactoryContext, session: Session): string[] {
  if (!session.projectId) return [];
  const item = ctx.store
    .items(session.projectId, ["building", "verifying"])
    .find((i) => i.builderSessionId === session.id);
  return item ? pullRequestSections(item) : [];
}
