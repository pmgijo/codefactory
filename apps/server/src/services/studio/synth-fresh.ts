import type { StudioService } from "./studio-service";

/** Saved readings nothing has used for this long are dropped. */
const ANSWERS_KEPT_DAYS = 90;

/**
 * A gap analysis never rests on code that has changed since it was read: what did, on either
 * side, is read again first, and what was compared with it is compared again.
 */
export async function bringUpToDate(
  studio: StudioService,
  projectId: string,
  say: (step: string) => void,
): Promise<void> {
  say("Looking for code that changed since it was read");
  const changed = await studio.codebase.sync(projectId, say);
  const older = await studio.legacy.sync(projectId, say);
  if (changed.length > 0) await studio.currentApp.recheck(projectId, changed, null);
  const compared = studio.doc(projectId).parity.map((p) => p.capabilityId);
  if (compared.length > 0 && changed.length + older.length > 0) {
    say("Comparing again what changed");
    await studio.parity.compare(projectId, new Set(compared));
  }
  const since = new Date(studio.now().getTime() - ANSWERS_KEPT_DAYS * 86_400_000);
  studio.deps.store.forgetAnswers(projectId, since.toISOString().slice(0, 10));
}
