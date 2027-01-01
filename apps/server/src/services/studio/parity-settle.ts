import type { StudioLegacyRule, StudioParityItem } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { type QueryHit, searchCodeByQuery } from "./code-index";
import { text, upTo } from "./lenient";
import type { Check } from "./parity";
import { Ref, settleItem } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import { NEW_DATA } from "./parity-evidence";
import { newAppFile, ruleQuery } from "./parity-new-side";
import { isThrottle } from "./parity-pace";
import { oldCode } from "./parity-terms";
import type { StudioService } from "./studio-service";

/**
 * The focused second stage of a part's compare: every rule the first pass didn't settle is asked
 * about again, on its own terms. The new app is searched for each rule (`ruleQuery`: its words,
 * its phrases as code, the old code's words beside it and the names a modern app may use,
 * `parity-terms.ts`), the capability's own modules first, and each rule is shown with its own old
 * code and what was found for it. `BATCH` rules a call, `LANES` calls at once.
 */

const BATCH = 3;
const SNIPPETS = 3;
const LANES = 3;

const Verdicts = z.object({
  rules: upTo(
    z.object({
      rule: z.coerce.number().int().positive().catch(0),
      verdict: z.enum(["same", "different", "missing", "unknown"]).catch("unknown"),
      legacy: Ref.default(null),
      current: Ref.default(null),
      legacySays: text(1_000).default(""),
      currentSays: text(1_000).default(""),
      confidence: z.enum(["high", "medium", "low"]).catch("medium"),
    }),
    BATCH * 2,
  ).catch([]),
});

const SYSTEM =
  "You are a senior engineer settling, rule by rule, whether a new application does what the legacy application it replaces did. Answer with one JSON object and nothing else.";

export interface Settled {
  /** Points for the rules done differently or not at all, and for those done the same. */
  items: StudioParityItem[];
  /** The rules still without a verdict. */
  unknown: string[];
  /** The provider asked to slow down: the whole part is asked again. */
  throttled: boolean;
}

/** A verdict for each rule given, by a search of the new app for it and one call per batch. */
export async function settleRules(
  studio: StudioService,
  projectId: string,
  t: Pick<Check, "id" | "roots" | "units" | "prefer">,
  chunk: Pick<Chunk, "n" | "parts">,
  rules: StudioLegacyRule[],
  terms: Map<string, string[]>,
  fresh: boolean,
): Promise<Settled> {
  if (rules.length === 0) return { items: [], unknown: [], throttled: false };
  // One pass over the files for every rule, each keeping its own hits.
  const hits = await searchCodeByQuery(
    t.roots.current,
    t.units,
    rules.map((r) => ruleQuery(chunk, r, terms.get(r.id) ?? [])),
    { per: SNIPPETS, accept: newAppFile, prefer: t.prefer, data: NEW_DATA },
  );
  const batches: number[] = [];
  for (let i = 0; i < rules.length; i += BATCH) batches.push(i);
  const items: StudioParityItem[] = [];
  const unknown: string[] = [];
  let throttled = false;
  for (let i = 0; i < batches.length && !throttled; i += LANES) {
    const got = await Promise.all(
      batches
        .slice(i, i + LANES)
        .map((from) =>
          settleBatch(
            studio,
            projectId,
            t.id,
            chunk,
            rules.slice(from, from + BATCH),
            hits.slice(from, from + BATCH),
            fresh,
          ),
        ),
    );
    for (const g of got) {
      if (g.throttled) throttled = true;
      items.push(...g.items);
      unknown.push(...g.unknown);
    }
  }
  return { items, unknown, throttled };
}

/** One call for a batch of rules, each shown with its old code and the new code found for it. */
async function settleBatch(
  studio: StudioService,
  projectId: string,
  capabilityId: string,
  chunk: Pick<Chunk, "n" | "parts">,
  rules: StudioLegacyRule[],
  hits: QueryHit[][],
  fresh: boolean,
): Promise<Settled> {
  const asked = await askJson(
    studio,
    projectId,
    "studio.parity.settle",
    SYSTEM,
    [
      "Each numbered rule below is done by an old application. The new application modernises the experience, so only the same business outcome matters, not the same names, screens or structure.",
      'For each rule give "verdict": "same" (the new code shown does it with the same outcome), "different" (the new code shown does it with another outcome: say exactly how), "missing" (nothing in the new code shown does it, where the code shown is clearly where it would be) or "unknown".',
      '"different" needs the new code doing it shown. A check simply not in the code shown may live elsewhere (seed data, another service, the screen), so it is "unknown". Count only what the code shows, and state no number you didn\'t count there.',
      '"legacy" and "current" are {"path", "line"} of the code that does it on each side, or null (for the new app its seed data counts). "legacySays" and "currentSays" are one plain sentence each. "confidence" is "high", "medium" or "low".',
      "",
      'Answer as {"rules": [{"rule": <its number>, "verdict", "legacy", "current", "legacySays", "currentSays", "confidence"}]}.',
      "",
      ...rules.flatMap((r, k) => [
        `## Rule ${k + 1}`,
        r.newStatement
          ? `${r.newStatement} (changed on purpose from: ${r.statement})`
          : r.statement,
        "Old app:",
        oldCode(chunk, r),
        "New app, found for this rule:",
        ...((hits[k] ?? []).length
          ? (hits[k] ?? []).map((h) => `#### ${h.at}\n${h.text}`)
          : ["(no code found in the new app)"]),
        "",
      ]),
    ].join("\n"),
    Verdicts,
    { reuse: true, fresh },
  );
  if (!asked.ok)
    return {
      items: [],
      unknown: isThrottle(asked.error) ? [] : rules.map((r) => r.id),
      throttled: isThrottle(asked.error),
    };
  const items: StudioParityItem[] = [];
  const done = new Set<string>();
  for (const v of asked.data.rules) {
    const rule = rules[v.rule - 1];
    if (!rule || done.has(rule.id) || v.verdict === "unknown") continue;
    done.add(rule.id);
    items.push({
      ...settleItem(capabilityId, {
        subject: rule.statement.slice(0, 250),
        kind: "rule",
        result: v.verdict === "same" ? "matches" : v.verdict,
        values: [],
        legacy: v.legacy ?? rule.code,
        current: v.verdict === "missing" ? null : v.current,
        legacySays: v.legacySays || rule.statement.slice(0, 1_000),
        currentSays: v.currentSays,
        confidence: v.confidence,
        ruleId: rule.id,
      }),
      chunk: chunk.n,
    });
  }
  // A rule the answer skipped or left unknown stays without a verdict.
  return {
    items,
    unknown: rules.filter((r) => !done.has(r.id)).map((r) => r.id),
    throttled: false,
  };
}
