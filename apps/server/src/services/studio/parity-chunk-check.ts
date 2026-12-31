import { askJson } from "./ask";
import type { Check } from "./parity";
import { Answer, settleItem } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import { withEvidence } from "./parity-evidence";
import { isThrottle } from "./parity-pace";
import type { CheckOutcome } from "./parity-result";
import { confirmPoints } from "./point-confirm";
import type { StudioService } from "./studio-service";

export const PARITY_SYSTEM = [
  "You are a senior engineer checking that a new application does exactly what the legacy application it replaces did, for one capability.",
  "Answer with one JSON object and nothing else.",
].join(" ");

/** One part of a capability's business rules: its points, and the rules said to be the same. */
export async function compareChunk(
  studio: StudioService,
  projectId: string,
  t: Check,
  chunk: Chunk,
  chunks: Chunk[],
  cancelled: () => boolean,
  fresh: boolean,
  tick: () => void,
): Promise<CheckOutcome> {
  const asked = await askJson(
    studio,
    projectId,
    "studio.parity",
    PARITY_SYSTEM,
    await t.prompt(chunk, chunks),
    Answer,
    { reuse: true, fresh },
  );
  if (!asked.ok) return { ok: false, error: asked.error };
  tick();
  const mine = new Set(chunk.rules.map((r) => r.id));
  // A point about the file that makes a call repeats what the exact check says about it.
  const callers = new Set(t.contracts.flatMap((c) => (c.code ? [c.code.path] : [])));
  const items = asked.data.items
    .filter((i) => !(i.legacy && callers.has(i.legacy.path)))
    .map((i) => ({
      ...settleItem(t.id, i),
      // A rule of another part isn't this part's to judge.
      ruleId: i.ruleId && (mine.has(i.ruleId) || chunks.length === 1) ? i.ruleId : null,
      chunk: chunk.n,
    }));
  // A point read as missing gets a search of the whole new app before it counts as a gap: it may
  // be done elsewhere than the files this part was given. One read as only in the new app gets one
  // of the whole old app. All of a part's points are confirmed in one call at most.
  const checked = items.filter(
    (i) => (i.result === "missing" && i.kind !== "enum") || i.result === "only-new",
  );
  const { answers, error } = await confirmPoints(
    studio,
    projectId,
    t.roots,
    t.units,
    checked.map((i) =>
      i.result === "missing"
        ? { look: "new" as const, subject: i.subject, says: i.legacySays }
        : { look: "old" as const, subject: i.subject, says: i.currentSays },
    ),
    fresh,
  );
  // Throttled: the part is asked again, its compare and confirmed points from what is saved.
  if (error && isThrottle(error)) return { ok: false, error };
  tick();
  for (const [n, i] of checked.entries()) {
    const s = answers[n];
    if (!s || cancelled()) continue;
    const k = items.indexOf(i);
    const newSide = i.result === "missing";
    items[k] = s.found
      ? {
          ...i,
          result: s.same ? "matches" : "different",
          ...(newSide
            ? { current: s.at ?? i.current, currentSays: s.says || i.currentSays }
            : { legacy: s.at ?? i.legacy, legacySays: s.says || i.legacySays }),
          searched: "found",
          wide: true,
        }
      : { ...i, searched: "not-found", wide: true };
  }
  // A rule with a point of its own is judged by that point, not by "same".
  const pointed = new Set(items.flatMap((i) => (i.ruleId ? [i.ruleId] : [])));
  return {
    ok: true,
    // A verdict needs a real file on each side it speaks of; otherwise it is Unsure.
    items: withEvidence(items, t.roots),
    same: asked.data.same.filter((r) => mine.has(r) && !pointed.has(r)),
  };
}
