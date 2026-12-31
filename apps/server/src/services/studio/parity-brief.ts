import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioContract,
  type StudioDoc,
} from "@codefactory/contracts";
import { searchCodeWide, searchTerms, unitsOf, wordsOf } from "./code-index";
import type { Chunk } from "./parity-chunks";
import { isProofPath } from "./parity-evidence";

/** The prompt each part of a capability's compare is asked with. */

/**
 * The prompt for one part of a capability (`parity-chunks.ts`): its features, its rules and its
 * old code, with the new app's code a search of every app finds for them.
 */
export async function chunkBrief(
  doc: StudioDoc,
  project: string,
  domain: string,
  cap: StudioCapability,
  chunk: Chunk,
  all: Chunk[],
  contracts: StudioContract[],
): Promise<string> {
  const evidence = doc.evidence.filter(
    (e) => e.capabilityId === cap.id || cap.evidence.includes(e.id),
  );
  const terms = [
    ...chunk.features.flatMap((f) => f.name.toLowerCase().split(/\W+/)),
    ...wordsOf(chunk.rules.map((r) => r.newStatement ?? r.statement).join(" "), 16),
    ...searchTerms(cap, evidence),
  ].filter((t, i, every) => t.length > 3 && every.indexOf(t) === i);
  const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
  // Every app of the new code, a few files at a time so the server keeps answering.
  const hits = (await searchCodeWide(project, units, terms.slice(0, 24))).filter((h) =>
    isProofPath(h.at.slice(0, h.at.lastIndexOf(":"))),
  );
  const current = hits.map((h) => `### ${h.at}\n${h.text}`).join("\n\n");
  const claims = evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.claim);
  const others = [
    ...new Set(all.filter((c) => c.n !== chunk.n).flatMap((c) => c.parts.map((p) => p.path))),
  ];
  const rules = chunk.features.flatMap((f) => [
    `### ${f.name} (${f.module})`,
    f.summary,
    f.steps.length ? `How people go through it: ${f.steps.join(" > ")}` : "",
    ...chunk.rules
      .filter((r) => featureOf(r, f.name, chunk))
      .map(
        (r) =>
          `- ${r.id}: ${r.status === "changed" && r.newStatement ? `${r.newStatement} (changed on purpose from: ${r.statement})` : r.statement}`,
      ),
  ]);
  return [
    `Compare an old app with its new version for one thing people do: "${domain} › ${cap.name}". People switch over once the new app does everything that matters here, so find what it does differently or not at all.`,
    all.length > 1
      ? `This is part ${chunk.n + 1} of ${all.length} of this capability's old code, with the rules that belong to it. The other parts${others.length ? ` (${others.slice(0, 12).join(", ")}${others.length > 12 ? ", …" : ""})` : ""} are compared on their own: compare only what this part does, and don't call anything missing because it isn't in this part.`
      : "",
    "",
    "Look at the business rules, validations, calculations, edge cases, error handling, what a person sees and fills in, and how they get there and move through it. How each app stores its data is its own business: don't compare tables or columns.",
    contracts.length
      ? `What is sent to other systems is checked apart, field by field, so leave it out: ${contracts.map((c) => c.name).join("; ")}.`
      : "",
    "One cause is one point: when a changed limit or a missing piece shows in several places, give it once, where it starts, and say there what follows from it. Leave out differences nobody using the product would notice.",
    "",
    'For each point: "subject" (a short plain name), "kind" (rule, validation, calculation, mapping, field, edge-case, error-handling, enum or navigation), "legacy" and "current" as {"path", "line"} from the code below, "legacySays", "currentSays", "ruleId" (the listed rule it checks, or null) and:',
    '- "result": "matches" (the same outcome for the person), "different" (both do it, with another outcome: say exactly how), "missing" (only the old app does it), "only-new" (worth knowing).',
    '- kind "enum": a fixed set of values, such as statuses or types. The new app may use names of its own, so give "values": for each old value "legacy", the "current" one that means the same (null when none does), and "at" {"path", "line"} where the new code defines or converts it.',
    '- kind "navigation": whether a person can still reach and finish it. Another route to the same outcome matches; a step or a way in they need that is gone is "missing".',
    '- "confidence": "high" when both sides are in the code shown, "medium" when one is inferred, "low" when the new app may do it in code not shown.',
    'A rule marked "changed on purpose" is compared with its new statement.',
    'Every point needs "legacy" and "current" pointing to a file that does it, as far as each side applies: code, never a folder, a test or a config file such as a .properties or .yml file. Compare the old code that does the work, not the settings it reads. Where no such file shows it, set "confidence" to "low".',
    "Count from the code shown, and state no number (how many rules, fields or steps) you didn't count there.",
    'Account for every listed rule: a point for each one the new app does differently or not at all, and in "same" the ids of the listed rules the new app does with the same outcome, from code you saw. Leave a rule out of both only when the code shown can\'t settle it.',
    "",
    'Answer as {"items": [{"subject", "kind", "result", "legacy", "current", "legacySays", "currentSays", "confidence", "ruleId", "values": []}], "same": ["<rule id>"]}, what matters most first.',
    "",
    "## The legacy features and their rules",
    ...rules,
    "",
    "## The legacy code",
    chunk.parts.length
      ? chunk.parts.map((p) => `=== ${p.path} (lines ${p.from} to ${p.to})\n${p.text}`).join("\n\n")
      : "(none of the legacy files could be read)",
    "",
    "## What the new app's code is known to do",
    ...(claims.length ? claims.map((c) => `- ${c}`) : ["(nothing recorded yet)"]),
    "",
    "## The new app's code that a search of every app found for this part",
    current || "(no matching code found in the new app)",
  ].join("\n");
}

/** Whether a rule of the part belongs to the feature named (rules carry their feature's rules). */
function featureOf(r: { id: string }, name: string, chunk: Chunk): boolean {
  const owner = chunk.owners.get(r.id);
  return owner === undefined ? chunk.features[0]?.name === name : owner === name;
}
