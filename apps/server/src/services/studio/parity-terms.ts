import type { StudioLegacyRule } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { upTo } from "./lenient";
import { ruleIdIn } from "./parity-answer";
import type { Chunk } from "./parity-chunks";
import type { StudioService } from "./studio-service";

/**
 * More names to search the new app by, for the rules a first compare left without a verdict. The
 * new app rarely uses the old app's words: a "hold" may be a "freeze", an "arrears" check
 * `isDelinquent`. One call for all of a part's open rules, each shown with the old code around it,
 * asks for the names its new version may use (identifiers, synonyms, constants, field and endpoint
 * names), so the focused second stage
 * (`parity-settle.ts`) and the confirming search find its counterpart.
 */

/** Names asked for per rule. */
export const NAMES_PER_RULE = 8;
/** Lines of the old code shown each side of a rule, so the names it really uses are seen. */
export const OLD_AROUND = 6;

/** The old code around a rule, numbered, when the part holds it; "" otherwise. */
export function oldCode(chunk: Pick<Chunk, "parts"> | undefined, rule: StudioLegacyRule): string {
  const at = rule.code;
  const line = at?.line;
  if (!chunk || !at || !line) return "";
  const part = chunk.parts.find((p) => p.path === at.path && p.from <= line && p.to >= line);
  if (!part) return "";
  const lines = part.text.split("\n");
  const k = line - part.from;
  return lines.slice(Math.max(0, k - OLD_AROUND), k + OLD_AROUND + 1).join("\n");
}

const Terms = z.object({
  items: upTo(
    z.object({
      id: z.string().trim().min(1).max(80),
      names: upTo(z.string().trim().min(2).max(60), NAMES_PER_RULE).catch([]),
    }),
    200,
  ).catch([]),
});

const SYSTEM =
  "You help search a rewritten application's code for the business rules of the application it replaces. Answer with one JSON object and nothing else.";

/**
 * The extra names of each open rule, by the rule's id; an error only when the call failed (the
 * caller tells a throttle from a failure). Rules the model left out simply get none.
 */
export async function expandRules(
  studio: StudioService,
  projectId: string,
  rules: StudioLegacyRule[],
  fresh: boolean,
  /** The part the rules come from: the old code around each rule is shown. */
  chunk?: Pick<Chunk, "parts">,
): Promise<{ names: Map<string, string[]>; error: string | null }> {
  const names = new Map<string, string[]>();
  if (rules.length === 0) return { names, error: null };
  const asked = await askJson(
    studio,
    projectId,
    "studio.parity.terms",
    SYSTEM,
    [
      "Each rule below is done by an old application. Its new version may do the same thing under other names.",
      `For each rule, give up to ${NAMES_PER_RULE} names the new code may use for it: function, class, constant, field, enum and endpoint names (as code would spell them, such as isDelinquent or MAX_TERM_MONTHS), and the plain synonyms a developer might choose. Leave out the rule's own words, which are searched already.`,
      "",
      'Answer as {"items": [{"id", "names": ["..."]}]}, one per rule, id as listed.',
      "",
      ...rules.flatMap((r) => {
        const code = oldCode(chunk, r);
        return [
          `- ${r.id}: ${r.newStatement ?? r.statement}`,
          ...(code ? [`  Old code around it (${r.code?.path}):`, code] : []),
        ];
      }),
    ].join("\n"),
    Terms,
    { reuse: true, fresh },
  );
  if (!asked.ok) return { names, error: asked.error };
  const ids = rules.map((r) => r.id);
  for (const item of asked.data.items) {
    const id = ruleIdIn(item.id, ids);
    if (!id) continue;
    names.set(id, [...new Set([...(names.get(id) ?? []), ...item.names])].slice(0, NAMES_PER_RULE));
  }
  return { names, error: null };
}
