import {
  asIsEntryOf,
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioLegacyRule,
  splitByRole,
} from "@codefactory/contracts";
import { type CodeUnit, searchCodeEach, unitsOf, wordsOf } from "./code-index";
import type { Chunk } from "./parity-chunks";
import { isProofPath, NEW_DATA } from "./parity-evidence";
import { fileText } from "./verify";

/**
 * The new app's code one part of a compare is given, about as much as its old code: first the
 * capability's own files (where its code evidence sits and what the code read placed on it), whole
 * where they fit, then what a search of every app finds for each rule of the part (`ruleQuery`:
 * its own words, the names it would have as code, and the names beside it in the old code), its
 * own modules first (`searchScope`), so each rule's counterpart has a chance to be shown. Built,
 * minified, vendored, public and docs files are never evidence (`NOISE_RESULT`); seed data the app
 * loads is (`newAppFile`). One pass over the files for all the rules; no agent is asked.
 */

export const NEW_PER_PART = 60_000;
/** The most of it the capability's own files take, so the rules' searches always get some. */
const OWN_MAX = 36_000;
const OWN_FILES = 12;
const PER_RULE = 2;
/** Lines of the old code each side of a rule read for the names it uses. */
const OLD_AROUND = 6;

/** Files no search answers: minified, public, built, vendored, docs, coverage and test results. */
export const NOISE_RESULT =
  /\.min\.|(^|\/)(public|dist|build|vendor|docs?|docs-site|webviewer|coverage|drizzle)(\/|$)|results\.xml$/i;

/** A file of the new app that may stand as evidence: code or seed data, never noise. */
export const newAppFile = (path: string) =>
  (isProofPath(path) || NEW_DATA.test(path)) && !NOISE_RESULT.test(path);

/** Words too common to tell a rule apart, left out of its phrases. */
export const FILLER = new Set(
  "the and for with when that this from into are was has not its any all but then than only each every also can may must will via per".split(
    " ",
  ),
);

/**
 * The phrases of a rule as code would name them: each two words that stand together joined
 * (`firsthome`, matching firstHome and FirstHome), with the third after them, and with an
 * underscore (`first_home`). Up to ten.
 */
export function phraseTerms(text: string): string[] {
  const words = (text.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [])
    .filter((w) => !FILLER.has(w))
    .slice(0, 9);
  const out: string[] = [];
  for (let i = 0; i + 1 < words.length && out.length < 10; i++) {
    const [a, b, c] = [words[i], words[i + 1], words[i + 2]];
    out.push(`${a}${b}`);
    if (c) out.push(`${a}${b}${c}`);
    out.push(`${a}_${b}`);
  }
  return [...new Set(out)].slice(0, 10);
}

/** The words the old code uses around a rule (its identifiers split at their humps). */
export function oldCodeWords(chunk: Pick<Chunk, "parts">, rule: StudioLegacyRule): string[] {
  const at = rule.code;
  const line = at?.line;
  if (!at || !line) return [];
  const part = chunk.parts.find((p) => p.path === at.path && p.from <= line && p.to >= line);
  if (!part) return [];
  const k = line - part.from;
  const near = part.text
    .split("\n")
    .slice(Math.max(0, k - OLD_AROUND), k + OLD_AROUND + 1)
    .join("\n")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return wordsOf(near, 4);
}

/**
 * What to search the new app by for one rule: its own words, its phrases as code would name them,
 * the words beside it in the old code, and the extra names an agent gave for it.
 */
export function ruleQuery(
  chunk: Pick<Chunk, "parts">,
  rule: StudioLegacyRule,
  extra: string[] = [],
): string[] {
  return [
    ...wordsOf(rule.newStatement ?? rule.statement, 6),
    ...phraseTerms(rule.statement),
    ...oldCodeWords(chunk, rule),
    ...extra.map((e) => e.toLowerCase()),
  ];
}

/**
 * Where a capability's code is, by the code evidence on it and the code read's entry for it,
 * split by role: the code that does the job, and what only shows or feeds it (screens, stubs).
 */
export function ownPlaces(
  doc: StudioDoc,
  cap: StudioCapability,
): { main: string[]; supporting: string[] } {
  const ids = new Set(cap.evidence);
  const refs = doc.evidence
    .filter(
      (e) =>
        (ids.has(e.id) || e.capabilityId === cap.id) &&
        e.sourceId === STUDIO_CODE_SOURCE &&
        e.location,
    )
    .map((e) => e.location);
  return splitByRole(refs, ownEntry(doc, cap));
}

/** Where a capability's code is, the code that does the job first. */
export function ownRefs(doc: StudioDoc, cap: StudioCapability): string[] {
  const { main, supporting } = ownPlaces(doc, cap);
  return [...main, ...supporting];
}

/**
 * Where a capability's searches look: every module of the new app, and of them the capability's
 * own (those holding its files) to read first and rank a little higher.
 */
export function searchScope(
  doc: StudioDoc,
  cap: StudioCapability | null,
): { units: CodeUnit[]; prefer: string[] } {
  const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
  if (!cap) return { units, prefer: [] };
  // Only the code that does the job marks the capability's own modules.
  const paths = ownPlaces(doc, cap).main.map((r) =>
    r.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, ""),
  );
  const prefer = units
    .flatMap((u) => (u.folders?.length ? u.folders : [u.module]))
    .map((f) => f.replace(/\/?\*$/, ""))
    .filter((f) => f && f !== "." && paths.some((p) => p === f || p.startsWith(`${f}/`)));
  return { units, prefer: [...new Set(prefer)] };
}

export async function newSide(
  doc: StudioDoc,
  project: string,
  cap: StudioCapability,
  chunk: Chunk,
): Promise<string> {
  const shown = new Set<string>();
  const { main, supporting } = ownPlaces(doc, cap);
  let chars = 0;
  const take = (refs: string[]) => {
    const out: string[] = [];
    for (const ref of refs) {
      if (shown.size >= OWN_FILES) break;
      const path = ref.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "");
      if (shown.has(path) || !newAppFile(path)) continue;
      const f = fileText(project, ref);
      if (!f || chars + f.text.length > OWN_MAX) continue;
      shown.add(f.path);
      out.push(`### ${f.path}\n${f.text}`);
      chars += f.text.length;
    }
    return out;
  };
  // The code that does the job first, so screens and stubs never crowd it out.
  const own = take(main);
  const helping = take(supporting);
  const queries = [
    ...chunk.rules.map((r) => ruleQuery(chunk, r)),
    ...chunk.features.map((f) => wordsOf(`${f.name} ${f.summary}`, 6)),
  ];
  const { units, prefer } = searchScope(doc, cap);
  const found = await searchCodeEach(project, units, queries, {
    per: PER_RULE,
    maxChars: NEW_PER_PART - chars,
    prefer,
    data: NEW_DATA,
    accept: (path) => newAppFile(path) && !shown.has(path),
  });
  return [
    own.length ? `### Its own files\n\n${own.join("\n\n")}` : "",
    helping.length ? `### Supporting code (screens, stubs)\n\n${helping.join("\n\n")}` : "",
    found.length
      ? `### Found for this part's rules in every app\n\n${found.map((h) => `#### ${h.at}\n${h.text}`).join("\n\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The code read's entry for the capability: its area's, or the same job's in another area. */
function ownEntry(doc: StudioDoc, cap: StudioCapability) {
  const area = doc.domains.find((d) => d.capabilities.some((c) => c.id === cap.id))?.name ?? "";
  return asIsEntryOf(doc.codebase?.asIs ?? [], area, cap.name);
}
