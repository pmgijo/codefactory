import type { StudioLegacyRule, StudioParityItem } from "@codefactory/contracts";
import { askJson } from "./ask";
import type { Check } from "./parity";
import { Answer, ruleIdIn, settleItem } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import { withEvidence } from "./parity-evidence";
import { ruleQuery } from "./parity-new-side";
import { isGap, isThrottle } from "./parity-pace";
import type { CheckOutcome } from "./parity-result";
import { openRules, settleRules } from "./parity-settle";
import { expandRules } from "./parity-terms";
import { confirmPoints } from "./point-confirm";
import type { StudioService } from "./studio-service";

export const PARITY_SYSTEM = [
  "You are a senior engineer checking that a new application does exactly what the legacy application it replaces did, for one capability.",
  "Answer with one JSON object and nothing else.",
].join(" ");

/**
 * One part of a capability's business rules, so that every rule gets a verdict: a first pass over
 * the part, then for the rules it left open more names to search by (`expandRules`) and a focused
 * second stage on just those rules (`settleRules`), then the confirming search across the whole
 * app for every gap and every point only in the new app.
 */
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
  // Ids as the model wrote them are matched to the listed ones loosely ("br-loans-1").
  const listed = (raw: string | null) => ruleIdIn(raw, mine);
  // A point about the file that makes a call repeats what the exact check says about it.
  const callers = new Set(t.contracts.flatMap((c) => (c.code ? [c.code.path] : [])));
  const items: StudioParityItem[] = asked.data.items
    .filter((i) => !(i.legacy && callers.has(i.legacy.path)))
    .map((i) => ({
      ...settleItem(t.id, i),
      // A rule of another part isn't this part's to judge.
      ruleId: listed(i.ruleId) ?? (chunks.length === 1 ? i.ruleId : null),
      chunk: chunk.n,
    }));
  const same = asked.data.same.flatMap((r) => listed(r) ?? []);
  // A verdict for every rule: the ones the first pass left open get names to search by and a
  // focused second stage of their own.
  const open = openRules(chunk.rules, items, same);
  let names = new Map<string, string[]>();
  if (open.length && !cancelled()) {
    const terms = await expandRules(studio, projectId, open, fresh, chunk);
    if (terms.error && isThrottle(terms.error)) return { ok: false, error: terms.error };
    names = terms.names;
    const settled = await settleRules(studio, projectId, t, chunk, open, names, fresh);
    if (settled.error && isThrottle(settled.error)) return { ok: false, error: settled.error };
    items.push(...settled.items);
    same.push(...settled.same);
  }
  // A gap (missing or different) gets a search of the whole new app before it counts: it may be
  // done elsewhere than the files this part was given. One read as only in the new app gets one of
  // the whole old app. The points are confirmed in groups of three, one call per group.
  const ruleOf = new Map(chunk.rules.map((r) => [r.id, r]));
  const checked = items.filter(
    (i) => (isGap(i.result) && i.kind !== "enum") || i.result === "only-new",
  );
  const { answers, error } = await confirmPoints(
    studio,
    projectId,
    t.roots,
    t.units,
    checked.map((i) =>
      isGap(i.result)
        ? {
            look: "new" as const,
            subject: i.subject,
            says: i.legacySays,
            // A rule's point is searched by its rule's query (names as code, old code's names).
            terms: ruleOf.get(i.ruleId ?? "")
              ? ruleQuery(
                  ruleOf.get(i.ruleId ?? "") as StudioLegacyRule,
                  chunk,
                  names.get(i.ruleId ?? ""),
                )
              : undefined,
          }
        : { look: "old" as const, subject: i.subject, says: i.currentSays },
    ),
    fresh,
    t.prefer,
  );
  // Throttled: the part is asked again, its compare and confirmed points from what is saved.
  if (error && isThrottle(error)) return { ok: false, error };
  tick();
  for (const [n, i] of checked.entries()) {
    const s = answers[n];
    if (!s || cancelled()) continue;
    const k = items.indexOf(i);
    const newSide = isGap(i.result);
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
      : i.result === "different"
        ? // Nowhere else does it the old way: the difference the part showed stands.
          { ...i, wide: true }
        : { ...i, searched: "not-found", wide: true };
  }
  // A rule with a point of its own is judged by that point, not by "same".
  const pointed = new Set(items.flatMap((i) => (i.ruleId ? [i.ruleId] : [])));
  return {
    ok: true,
    // A verdict needs a real file on each side it speaks of; otherwise it is Unsure.
    items: withEvidence(items, t.roots),
    same: [...new Set(same)].filter((r) => mine.has(r) && !pointed.has(r)),
  };
}
