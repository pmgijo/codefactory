import type { FactoryItem } from "@codefactory/contracts";
import { STUDIO_CODE_SOURCE } from "@codefactory/contracts";
import { legacyRoot, readInventory } from "./legacy-files";
import { type EpicLegacy, legacyLines } from "./legacy-handoff";
import type { StudioService } from "./studio-service";

/**
 * The old app's rules for any factory item, not only Studio's. A Sonar, Snyk or GitHub fix can
 * quietly change a rule the new app carries over from the old one, and its builder would never
 * know. So in a project whose old app has been mapped (the only switch), each item's files and
 * the capabilities it names are looked up on the map, and the business rules, retired rules and
 * downstream contracts of the old features behind those capabilities go into the builder's and
 * the reviewer's brief. Studio's own stories already carry them, so they get nothing here. The
 * map is the reviewed version; the agent opens the old code only at a rule's file:line, when the
 * old app's folder is on this machine, and never reads the old app on its own.
 */

const PATH =
  /(?:[\w@.-]+\/)*[\w@.-]+\.(?:tsx?|jsx?|mjs|cjs|java|kt|cs|py|go|rb|php|scala|vue|sql|html)\b/g;
const MAX_RULES = 40;
const MAX_CONTRACTS = 10;

const clean = (p: string) => p.replace(/^\.?\//, "").replace(/:\d+(?::\d+)?$/, "");

/** The files a piece of text names, as repository paths. */
export function pathsIn(text: string): string[] {
  return [...new Set((text.match(PATH) ?? []).map(clean))].slice(0, 50);
}

const same = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

/** The brief's block for what this item touches of the old app; empty when nothing matches. */
export function itemLegacyBrief(studio: StudioService, item: FactoryItem): string {
  if (!studio.enabled() || item.source === "studio") return "";
  const project = studio.deps.project(item.projectId);
  const inventory = readInventory(project.path);
  if (inventory.length === 0) return "";
  const doc = studio.doc(item.projectId);
  const text = [
    item.title,
    item.summary,
    ...item.acceptanceCriteria,
    item.investigation?.details ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  const lower = text.toLowerCase();
  const files = pathsIn(text);
  const caps = doc.domains.flatMap((d) => d.capabilities);
  const touched = new Set<string>();
  // The files it names, through the code evidence that backs each capability.
  for (const e of doc.evidence) {
    if (e.sourceId !== STUDIO_CODE_SOURCE || !e.location) continue;
    const path = clean(e.location);
    if (!files.some((f) => same(f, path))) continue;
    if (e.capabilityId) touched.add(e.capabilityId);
    for (const c of caps) if (c.evidence.includes(e.id)) touched.add(c.id);
  }
  // A capability it names outright.
  for (const c of caps)
    if (c.name.length >= 6 && lower.includes(c.name.toLowerCase())) touched.add(c.id);
  if (touched.size === 0) return "";

  const legacy: EpicLegacy = { features: [], rules: [], retired: [], contracts: [] };
  for (const mod of inventory)
    for (const f of mod.features) {
      if (!f.capabilityId || !touched.has(f.capabilityId) || f.treatment === "retire") continue;
      legacy.features.push(`${f.id} ${f.name}`);
      for (const r of f.rules) {
        const list = r.status === "retired" ? legacy.retired : legacy.rules;
        if (list.length < MAX_RULES) list.push(r);
      }
      for (const id of f.contractIds) {
        const c = mod.contracts.find((x) => x.id === id);
        if (
          c &&
          legacy.contracts.length < MAX_CONTRACTS &&
          !legacy.contracts.some((x) => x.id === c.id)
        )
          legacy.contracts.push(c);
      }
    }
  if (legacy.features.length === 0) return "";
  const names = caps.filter((c) => touched.has(c.id)).map((c) => c.name);
  const source = doc.sources.find((s) => s.kind === "legacy");
  let root: string | null = null;
  try {
    root = source?.path ? legacyRoot(project.path, source.path) : null;
  } catch {
    root = null;
  }
  return [
    "<old-app-rules>",
    `This work touches ${names.join(", ")}, which carry over business rules from the old app it replaces. They come from the reviewed map of the old app. Keep each one true; if the work has to change one, say which rule id and why in the pull request.`,
    ...legacyLines(legacy),
    "",
    root
      ? `The old app's code is at \`${root}\`. For more on a rule, open the legacy file:line it gives; don't read the old app beyond that.`
      : "The old app's code isn't on this machine: go by the rules as written.",
    "</old-app-rules>",
  ].join("\n");
}
