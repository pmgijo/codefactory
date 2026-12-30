import type { StudioChange, StudioDomain } from "./studio";

/**
 * Accepted gaps with no story to build them. A gap on a capability (a new one, or one the code
 * does only partly) can be accepted with no story, so Plan drafts one for it, once: the drafted
 * story's id is the gap's.
 */

const GAP_OPS: StudioChange["op"][] = ["add-capability", "edit-capability"];

/** The id of the story drafted for a gap. */
export const draftIdOf = (changeId: string) => `st-gap-${changeId}`.slice(0, 200);

/** The capability a gap is about, on the map. */
export const gapCapability = (domains: StudioDomain[], change: StudioChange) => {
  const id = change.capabilityId ?? change.capability?.id ?? null;
  return domains.flatMap((d) => d.capabilities).find((c) => c.id === id);
};

/** Whether an accepted gap still has no story to build it. */
export function needsDraft(domains: StudioDomain[], change: StudioChange): boolean {
  if (change.status !== "accepted" || !GAP_OPS.includes(change.op)) return false;
  const cap = gapCapability(domains, change);
  if (!cap || cap.state === "built") return false;
  if (cap.epics.some((e) => e.stories.some((s) => s.id === draftIdOf(change.id)))) return false;
  // A new capability that came with its breakdown already has its stories.
  return !(change.capability?.epics ?? []).some((e) => e.stories.length > 0);
}

/** Every accepted gap on the map with no story yet. */
export function undrafted(domains: StudioDomain[], changes: StudioChange[]): StudioChange[] {
  return changes.filter((c) => needsDraft(domains, c));
}
