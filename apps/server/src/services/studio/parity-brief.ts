import { resolve, sep } from "node:path";
import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioContract,
  type StudioDoc,
  type StudioLegacyModule,
} from "@codefactory/contracts";
import { searchCodeAsync, searchTerms, unitsOf } from "./code-index";
import { readText } from "./material";
import { isProofPath } from "./parity-evidence";

/** The prompt one capability's compare is asked with, and the legacy code put in it. */

const LEGACY_FILE_MAX = 20_000;
const LEGACY_TOTAL_MAX = 60_000;

/** The prompt for one capability. */
export async function parityBrief(
  doc: StudioDoc,
  project: string,
  root: string,
  domain: string,
  cap: StudioCapability,
  features: { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[],
  contracts: StudioContract[],
): Promise<string> {
  const legacy = legacyCode(
    root,
    features.flatMap((f) => f.feature.code.map((r) => r.path)),
  );
  const evidence = doc.evidence.filter(
    (e) => e.capabilityId === cap.id || cap.evidence.includes(e.id),
  );
  const terms = [
    ...searchTerms(cap, evidence),
    ...features.flatMap((f) => f.feature.name.toLowerCase().split(/\W+/)),
  ].filter((t, i, all) => t.length > 3 && all.indexOf(t) === i);
  const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
  // Read a few files at a time, so the server keeps answering; the same lines are found.
  const hits = await searchCodeAsync(project, units, terms.slice(0, 24));
  const current = hits.map((h) => `### ${h.at}\n${h.text}`).join("\n\n");
  const claims = evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.claim);
  const rules = features.flatMap(({ mod, feature }) => [
    `### ${feature.name} (${mod.module})`,
    feature.summary,
    feature.steps.length ? `How people go through it: ${feature.steps.join(" > ")}` : "",
    ...feature.rules
      .filter((r) => r.status !== "retired")
      .map(
        (r) =>
          `- ${r.id}: ${r.status === "changed" && r.newStatement ? `${r.newStatement} (changed on purpose from: ${r.statement})` : r.statement}`,
      ),
  ]);
  return [
    `Compare an old app with its new version for one thing people do: "${domain} › ${cap.name}". People switch over once the new app does everything that matters here, so find what it does differently or not at all.`,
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
    "",
    'Answer as {"items": [{"subject", "kind", "result", "legacy", "current", "legacySays", "currentSays", "confidence", "ruleId", "values": []}]}, what matters most first.',
    "",
    "## The legacy features and their rules",
    ...rules,
    "",
    "## The legacy code",
    legacy || "(none of the legacy files could be read)",
    "",
    "## What the new app's code is known to do",
    ...(claims.length ? claims.map((c) => `- ${c}`) : ["(nothing recorded yet)"]),
    "",
    "## The new app's code that matches this capability",
    current || "(no matching code found in the new app)",
  ].join("\n");
}

/** The legacy files the features name, numbered, capped. */
function legacyCode(root: string, paths: string[]): string {
  const parts: string[] = [];
  let total = 0;
  for (const path of [...new Set(paths)]) {
    // Settings and tests aren't the code that does the work.
    if (!isProofPath(path)) continue;
    const abs = resolve(root, path);
    if (abs !== root && !abs.startsWith(root + sep)) continue;
    const body = readText(abs, LEGACY_FILE_MAX);
    if (!body || total >= LEGACY_TOTAL_MAX) continue;
    parts.push(
      `=== ${path}\n${body
        .split("\n")
        .map((l, i) => `${i + 1}: ${l}`)
        .join("\n")}`,
    );
    total += body.length;
  }
  return parts.join("\n\n");
}
