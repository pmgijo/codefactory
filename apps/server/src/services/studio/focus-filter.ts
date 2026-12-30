import {
  featureInFocus,
  inFocus,
  type StudioChange,
  type StudioDoc,
  type StudioLegacyModule,
} from "@codefactory/contracts";

/**
 * What planning and the hand-off see of the project's focus: the old features in it (and the
 * shared ones), and no work for a capability outside it. Nothing is marked not applicable, so
 * widening the focus brings it all back.
 */

/** The old app's features in focus; the rest are left out, as they are, not retired. */
export function focusInventory(
  doc: StudioDoc,
  inventory: StudioLegacyModule[],
): StudioLegacyModule[] {
  if (!doc.focus) return inventory;
  return inventory.map((m) => ({
    ...m,
    features: m.features.filter((f) => featureInFocus(f, doc.focus)),
  }));
}

/** The changes planned for capabilities in focus; new capabilities have no tag yet and stay. */
export function inFocusChanges<C extends Pick<StudioChange, "capabilityId">>(
  doc: StudioDoc,
  changes: C[],
): C[] {
  if (!doc.focus) return changes;
  const out = new Set(
    doc.domains.flatMap((d) =>
      d.capabilities.filter((c) => !inFocus(c.scope, doc.focus)).map((c) => c.id),
    ),
  );
  return changes.filter((c) => !c.capabilityId || !out.has(c.capabilityId));
}
