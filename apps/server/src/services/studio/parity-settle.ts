import type { StudioLegacyRule, StudioParityItem } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { searchCodeByQueries } from "./code-index";
import { someText, text, upTo } from "./lenient";
import type { Check } from "./parity";
import { ruleIdIn, settleItem } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import { newAppFile, ruleQuery } from "./parity-new-side";
import type { StudioService } from "./studio-service";

/**
 * The focused second stage of a part's compare: every rule the first pass left without a verdict
 * (no point of its own and not said to be the same) is asked about again, on its own terms. The
 * new app is searched for each of those rules (`ruleQuery`: its words, its names as code, the old
 * code's names beside it and the names its new version may use, `parity-terms.ts`), the
 * capability's own modules first, and each rule is shown with its own code. Rules are asked about
 * in batches of `BATCH`, one call each.
 * A rule that does the same is added to "same"; one done differently or not at all becomes a point,
 * which the confirming search then checks across the whole app like any other.
 */

/** Code shown per rule, the most of it per rule, and rules asked about in one call. */
const SNIPPETS = 3;
const RULE_CHARS = 12_000;
const BATCH = 8;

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
  t: Pick<Check, "id" | "roots" | "units" | "prefer">,
  chunk: Pick<Chunk, "n" | "parts">,
  rules: StudioLegacyRule[],
  names: Map<string, string[]>,
  fresh: boolean,
): Promise<{ items: StudioParityItem[]; same: string[]; error: string | null }> {
  if (rules.length === 0) return { items: [], same: [], error: null };
  // One pass over the files for every open rule, each keeping its own hits.
  const code = await searchCodeByQueries(
    t.roots.current,
    t.units,
    rules.map((r) => ruleQuery(r, chunk, names.get(r.id) ?? [])),
    { per: SNIPPETS, maxChars: RULE_CHARS, prefer: t.prefer, data: true, accept: newAppFile },
  );
  const items: StudioParityItem[] = [];
  const same: string[] = [];
  for (let i = 0; i < rules.length; i += BATCH) {
    const got = await settleBatch(
      studio,
      projectId,
      t.id,
      chunk.n,
      rules.slice(i, i + BATCH),
      code.slice(i, i + BATCH),
      fresh,
    );
    if (got.error) return { items, same, error: got.error };
    items.push(...got.items);
    same.push(...got.same);
  }
  return { items, same, error: null };
}

/** One call for a batch of open rules, each shown with the new app's code found for it. */
async function settleBatch(
  studio: StudioService,
  projectId: string,
  capabilityId: string,
  n: number,
  rules: StudioLegacyRule[],
  code: { at: string; text: string }[][],
  fresh: boolean,
): Promise<{ items: StudioParityItem[]; same: string[]; error: string | null }> {
  const asked = await askJson(
    studio,
    projectId,
    "studio.parity.settle",
    SYSTEM,
    [
      "A first compare of an old app and its new version left the rules below without a verdict. Settle each one from the new app's code shown under it, found by searching the whole new app for that rule.",
      '"result": "matches" (the new app does it with the same outcome for the person, conditions included), "different" (it does it with another outcome: say exactly how) or "missing" (nothing shown does it). Seed data the new app loads counts as doing it.',
      '"current" is {"path", "line"} of the new code that does it (one of the places shown under that rule, never a test), or null when missing. "subject" is a short plain name; "legacySays" and "currentSays" are one plain sentence each. Leave a rule out only when the code shown truly can\'t settle it. Say no number you didn\'t count in the code.',
      "",
      'Answer as {"items": [{"id", "subject", "result", "current", "currentSays", "legacySays", "confidence"}]}, id as listed.',
      "",
      ...rules.flatMap((r, k) => [
        `## ${r.id}: ${r.newStatement ?? r.statement}${r.code ? ` (old app: ${r.code.path}${r.code.line ? `:${r.code.line}` : ""})` : ""}`,
        ...((code[k] ?? []).length
          ? (code[k] ?? []).map((h) => `### ${h.at}\n${h.text}`)
          : ["(nothing was found for it)"]),
        "",
      ]),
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
      ...settleItem(capabilityId, {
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
      chunk: n,
    });
  }
  return { items, same, error: null };
}
