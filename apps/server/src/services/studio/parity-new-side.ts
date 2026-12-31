import { STUDIO_CODE_SOURCE, type StudioCapability, type StudioDoc } from "@codefactory/contracts";
import { searchCodeEach, unitsOf, wordsOf } from "./code-index";
import type { Chunk } from "./parity-chunks";
import { isProofPath } from "./parity-evidence";
import { fileText } from "./verify";

/**
 * The new app's code one part of a compare is given, about as much as its old code: first the
 * capability's own files (where its code evidence sits and what the code read placed on it), whole
 * where they fit, then what a search of every app finds for each rule of the part, by that rule's
 * own words, so each rule's counterpart has a chance to be shown. One pass over the files for all
 * the rules; no agent is asked.
 */

export const NEW_PER_PART = 60_000;
/** The most of it the capability's own files take, so the rules' searches always get some. */
const OWN_MAX = 36_000;
const OWN_FILES = 12;
const PER_RULE = 2;

export async function newSide(
  doc: StudioDoc,
  project: string,
  cap: StudioCapability,
  chunk: Chunk,
): Promise<string> {
  const ids = new Set(cap.evidence);
  const refs = [
    ...doc.evidence
      .filter(
        (e) =>
          (ids.has(e.id) || e.capabilityId === cap.id) &&
          e.sourceId === STUDIO_CODE_SOURCE &&
          e.location,
      )
      .map((e) => e.location),
    ...ownAt(doc, cap),
  ];
  const shown = new Set<string>();
  const own: string[] = [];
  let chars = 0;
  for (const ref of refs) {
    if (shown.size >= OWN_FILES) break;
    const path = ref.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "");
    if (shown.has(path) || !isProofPath(path)) continue;
    const f = fileText(project, ref);
    if (!f || chars + f.text.length > OWN_MAX) continue;
    shown.add(f.path);
    own.push(`### ${f.path}\n${f.text}`);
    chars += f.text.length;
  }
  const queries = [
    ...chunk.rules.map((r) => wordsOf(r.newStatement ?? r.statement, 6)),
    ...chunk.features.map((f) => wordsOf(`${f.name} ${f.summary}`, 6)),
  ];
  const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
  const found = (
    await searchCodeEach(project, units, queries, {
      per: PER_RULE,
      maxChars: NEW_PER_PART - chars,
    })
  ).filter((h) => {
    const path = h.at.slice(0, h.at.lastIndexOf(":"));
    return isProofPath(path) && !shown.has(path);
  });
  return [
    own.length ? `### Its own files\n\n${own.join("\n\n")}` : "",
    found.length
      ? `### Found for this part's rules in every app\n\n${found.map((h) => `#### ${h.at}\n${h.text}`).join("\n\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** What the code read placed on the capability: the files of its area's entry. */
function ownAt(doc: StudioDoc, cap: StudioCapability): string[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const area = doc.domains.find((d) => d.capabilities.some((c) => c.id === cap.id))?.name ?? "";
  const asIs = doc.codebase?.asIs ?? [];
  const built =
    asIs.find((d) => same(d.name, area))?.capabilities.find((c) => same(c.name, cap.name)) ??
    asIs.flatMap((d) => d.capabilities).find((c) => same(c.name, cap.name));
  return built?.at ?? [];
}
