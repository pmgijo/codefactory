import type { StudioLegacyRule, StudioParityItem } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { searchCodeEach, wordsOf } from "./code-index";
import { someText, text, upTo } from "./lenient";
import type { Check } from "./parity";
import { ruleIdIn, settleItem } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import { isProofPath } from "./parity-evidence";
import type { StudioService } from "./studio-service";

/**
 * The focused second stage of a part's compare: every rule the first pass left without a verdict
 * (no point of its own and not said to be the same) is asked about again, on its own terms. The
 * new app is searched for each of those rules by its own words and the names its new version may
 * use (`parity-terms.ts`), and one call reads that code beside the rules and gives each a verdict.
 * A rule that does the same is added to "same"; one done differently or not at all becomes a point,
 * which the confirming search then checks across the whole app like any other.
 */

/** Hits kept per rule, and the new app's code shown for all the open rules of a part. */
const PER_RULE = 3;
const SETTLE_CHARS = 60_000;

const Ref = z
  .object({ path: someText(1_000), line: z.int().positive().nullable().catch(null) })
  .nullable()
  .catch(null);

const Verdicts = z.object({
  items: upTo(
    z.object({
      id: z.string().trim().min(1).max(80),
      subject: someText(300),
      result: z.enum(["matches", "different", "missing"]),
      current: Ref.default(null),
      currentSays: text(1_000).default(""),
      legacySays: text(1_000).default(""),
      confidence: z.enum(["high", "medium", "low"]).catch("medium"),
    }),
    200,
  ).catch([]),
});

const SYSTEM =
  "You are a senior engineer settling, rule by rule, whether a new application does what the legacy application it replaces did. Answer with one JSON object and nothing else.";

/** Rules of a part with no verdict yet: no point names them and they aren't listed as the same. */
export function openRules(
  rules: StudioLegacyRule[],
  items: Pick<StudioParityItem, "ruleId">[],
  same: string[],
): StudioLegacyRule[] {
  const settled = new Set([...same, ...items.flatMap((i) => (i.ruleId ? [i.ruleId] : []))]);
  return rules.filter((r) => r.status !== "retired" && !settled.has(r.id));
}

/**
 * A verdict for each open rule: points for the ones done differently or not at all, ids for the
 * ones done the same. Rules the model still can't settle stay open. An error only when the call
 * failed.
 */
export async function settleRules(
  studio: StudioService,
  projectId: string,
  t: Pick<Check, "id" | "roots" | "units">,
  chunk: Pick<Chunk, "n">,
  rules: StudioLegacyRule[],
  names: Map<string, string[]>,
  fresh: boolean,
): Promise<{ items: StudioParityItem[]; same: string[]; error: string | null }> {
  if (rules.length === 0) return { items: [], same: [], error: null };
  const queries = rules.map((r) => {
    const own = wordsOf(r.newStatement ?? r.statement, 6);
    const more = wordsOf((names.get(r.id) ?? []).join(" "), 6).filter((w) => !own.includes(w));
    return [...own, ...more];
  });
  const found = (
    await searchCodeEach(t.roots.current, t.units, queries, {
      per: PER_RULE,
      maxChars: SETTLE_CHARS,
    })
  ).filter((h) => isProofPath(h.at.slice(0, h.at.lastIndexOf(":"))));
  const asked = await askJson(
    studio,
    projectId,
    "studio.parity.settle",
    SYSTEM,
    [
      "A first compare of an old app and its new version left the rules below without a verdict. Settle each one from the new app's code shown, found by searching the whole new app for that rule.",
      '"result": "matches" (the new app does it with the same outcome for the person, conditions included), "different" (it does it with another outcome: say exactly how) or "missing" (nothing shown does it). Seed data the new app loads counts as doing it.',
      '"current" is {"path", "line"} of the new code that does it (one of the places shown, never a test), or null when missing. "subject" is a short plain name; "legacySays" and "currentSays" are one plain sentence each. Leave a rule out only when the code shown truly can\'t settle it. Say no number you didn\'t count in the code.',
      "",
      'Answer as {"items": [{"id", "subject", "result", "current", "currentSays", "legacySays", "confidence"}]}, id as listed.',
      "",
      "## The rules",
      ...rules.map(
        (r) =>
          `- ${r.id}: ${r.newStatement ?? r.statement}${r.code ? ` (old app: ${r.code.path}${r.code.line ? `:${r.code.line}` : ""})` : ""}`,
      ),
      "",
      "## The new app's code found for them",
      ...(found.length ? found.map((h) => `### ${h.at}\n${h.text}`) : ["(nothing was found)"]),
    ].join("\n"),
    Verdicts,
    { reuse: true, fresh },
  );
  if (!asked.ok) return { items: [], same: [], error: asked.error };
  const byId = new Map(rules.map((r) => [r.id, r]));
  const items: StudioParityItem[] = [];
  const same: string[] = [];
  const done = new Set<string>();
  for (const v of asked.data.items) {
    const id = ruleIdIn(v.id, byId.keys());
    const rule = id ? byId.get(id) : undefined;
    if (!id || !rule || done.has(id)) continue;
    done.add(id);
    if (v.result === "matches") {
      same.push(id);
      continue;
    }
    items.push({
      ...settleItem(t.id, {
        subject: v.subject,
        kind: "rule",
        result: v.result,
        values: [],
        legacy: rule.code,
        current: v.result === "missing" ? null : v.current,
        legacySays: v.legacySays || rule.statement,
        currentSays: v.currentSays,
        confidence: v.confidence,
        ruleId: id,
      }),
      chunk: chunk.n,
    });
  }
  return { items, same, error: null };
}
