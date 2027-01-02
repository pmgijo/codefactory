import type { StudioLegacyRule } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { upTo } from "./lenient";
import type { Chunk } from "./parity-chunks";
import type { StudioService } from "./studio-service";

/**
 * More names to search the new app by, for a part's rules. The new app modernises the experience:
 * its screens, services and data are named its own way, so a "credit assessment" may be a
 * `CreditAssessmentTab` and an "arrears" check `isDelinquent`. Each rule is shown with the old code
 * around it and the model gives the words a modern app would use for the same behaviour, so the
 * focused second stage (`parity-settle.ts`) and the confirming search find its counterpart.
 */

/** Names asked for per rule, and rules asked about in one call. */
export const NAMES_PER_RULE = 10;
const RULES_PER_CALL = 8;

/**
 * The old code around a rule, `around` lines each side, with its path; or a plain note of why
 * there is none.
 */
export function oldCode(chunk: Pick<Chunk, "parts">, rule: StudioLegacyRule, around = 20): string {
  const at = rule.code;
  const line = at?.line;
  if (!at || !line) return "(the scan gave no place in the code for this rule)";
  const part = chunk.parts.find((p) => p.path === at.path && p.from <= line && p.to >= line);
  if (!part) return "(that code is not in this part)";
  const lines = part.text.split("\n");
  const k = line - part.from;
  const from = Math.max(0, k - around);
  return [
    at.path,
    ...lines.slice(from, k + around + 1).map((l, j) => `${part.from + from + j}: ${l}`),
  ].join("\n");
}

const Terms = z.object({
  rules: upTo(
    z.object({
      rule: z.coerce.number().int().positive().catch(0),
      names: upTo(z.string().trim().min(2).max(60), NAMES_PER_RULE).catch([]),
    }),
    RULES_PER_CALL * 2,
  ).catch([]),
});

const SYSTEM =
  "You help search a modernised application's code for the business rules of the application it replaces. Answer with one JSON object and nothing else.";

/**
 * The extra names of each rule, by the rule's id, asked `RULES_PER_CALL` rules at a time. A call
 * that fails leaves its rules with none: they are still searched by their own words.
 */
export async function expandRules(
  studio: StudioService,
  projectId: string,
  chunk: Pick<Chunk, "parts">,
  rules: StudioLegacyRule[],
  fresh: boolean,
): Promise<Map<string, string[]>> {
  const names = new Map<string, string[]>();
  for (let i = 0; i < rules.length; i += RULES_PER_CALL) {
    const batch = rules.slice(i, i + RULES_PER_CALL);
    const asked = await askJson(
      studio,
      projectId,
      "studio.parity",
      SYSTEM,
      [
        "Each numbered rule below is from an old application. The new application modernises the experience: its screens, services and data are named and organised its own way.",
        `For each rule, give up to ${NAMES_PER_RULE} words or identifiers a modern app would use for the same behaviour: names of screens or components (such as "CreditAssessmentTab"), services, endpoints, fields, enum values, question ids, error or status codes, and plain synonyms. Use camelCase or snake_case where code would. Do not repeat the rule's own words.`,
        "",
        'Answer as {"rules": [{"rule": <its number>, "names": ["..."]}]}.',
        "",
        ...batch.flatMap((r, k) => [
          `## Rule ${k + 1}`,
          r.newStatement ?? r.statement,
          "Old code:",
          oldCode(chunk, r, 8),
          "",
        ]),
      ].join("\n"),
      Terms,
      { reuse: true, fresh },
    );
    if (!asked.ok) continue;
    for (const item of asked.data.rules) {
      const rule = batch[item.rule - 1];
      if (!rule) continue;
      names.set(
        rule.id,
        [...new Set([...(names.get(rule.id) ?? []), ...item.names])].slice(0, NAMES_PER_RULE),
      );
    }
  }
  return names;
}
