import { STUDIO_CODE_SOURCE, type StudioChange, type StudioDoc } from "@codefactory/contracts";
import { overlap } from "./value-gate";

/**
 * The hard check before Review: proposed work the backlog already holds never comes back as new
 * work. An epic or story whose title closely matches a story or epic already on the map is left
 * out; an epic keeps only its stories the backlog doesn't hold. Whether the code already does it
 * is judged by the value gate, from the code check's findings (`codeClaims`).
 */

export const ALREADY_IN_BACKLOG = "Already in the backlog";
export const ALREADY_BUILT = "Already built";

/** Similar enough to be the same piece of work. */
const SAME = 0.6;

export function dropInBacklog(
  doc: StudioDoc,
  changes: StudioChange[],
): { changes: StudioChange[]; leftOut: { title: string; why: string }[] } {
  const stories = doc.domains.flatMap((d) =>
    d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories.map((s) => s.title))),
  );
  const epics = doc.domains.flatMap((d) =>
    d.capabilities.flatMap((c) => c.epics.map((e) => e.title)),
  );
  const held = (title: string, list: string[]) => list.some((t) => overlap(title, t) >= SAME);
  const leftOut: { title: string; why: string }[] = [];
  const out = changes.flatMap((c): StudioChange[] => {
    if (c.status !== "pending") return [c];
    if ((c.op === "add-story" || c.op === "add-bug") && c.story && held(c.story.title, stories)) {
      leftOut.push({ title: c.story.title, why: ALREADY_IN_BACKLOG });
      return [];
    }
    if (c.op !== "add-epic" || !c.epic) return [c];
    const fresh = c.epic.stories.filter((s) => !held(s.title, stories));
    for (const s of c.epic.stories)
      if (!fresh.includes(s)) leftOut.push({ title: s.title, why: ALREADY_IN_BACKLOG });
    if (fresh.length === 0 && (c.epic.stories.length > 0 || held(c.epic.title, epics))) {
      if (c.epic.stories.length === 0)
        leftOut.push({ title: c.epic.title, why: ALREADY_IN_BACKLOG });
      return [];
    }
    if (fresh.length === c.epic.stories.length) return [c];
    const epic = { ...c.epic, stories: fresh };
    return [
      {
        ...c,
        epic,
        after: [epic.title, epic.summary, ...fresh.map((s) => `- ${s.title}`)]
          .filter(Boolean)
          .join("\n"),
      },
    ];
  });
  return { changes: out, leftOut };
}

/** What the code check found the code already does for a capability, one claim a line. */
export function codeClaims(doc: StudioDoc, evidenceIds: string[]): string[] {
  const ids = new Set(evidenceIds);
  return doc.evidence
    .filter((e) => ids.has(e.id) && e.sourceId === STUDIO_CODE_SOURCE)
    .map((e) => e.claim)
    .slice(0, 12);
}
