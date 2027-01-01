import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioLegacyRule,
} from "@codefactory/contracts";
import { type CodeUnit, searchCodeEach, unitsOf, wordsOf } from "./code-index";
import type { Chunk } from "./parity-chunks";
import { isProofPath } from "./parity-evidence";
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
const OLD_AROUND = 8;

/** Files no search answers: built, minified, vendored, public assets and docs. */
export const NOISE_RESULT =
  /(^|\/)(dist|build|out|coverage|vendor|vendors|node_modules|bower_components|public|static|docs?|generated|\.next|target)\/|\.(min|bundle)\.[a-z]+$|\.map$|\.d\.ts$/i;

/** A file of the new app that may stand as evidence: code or seed data, never noise. */
export const newAppFile = (path: string) => isProofPath(path) && !NOISE_RESULT.test(path);

/** Words of a rule too common to tell it apart. */
export const FILLER = new Set(
  "shall should must will when then than that this with from into only also each every value values field fields rule rules check checks checked applies apply application app system user users customer record records data".split(
    " ",
  ),
);

const CODE_WORDS = new Set(
  "public private protected static final return class interface extends implements import package function const let var void null true false new this super else case switch break continue throw throws catch finally string number boolean integer long double float object list array map".split(
    " ",
  ),
);

/**
 * The phrases of a rule as code would name them: two and three words that stand together, joined
 * (`firsthomebuyer`, matching firstHomeBuyer and FirstHomeBuyer) and with underscores
 * (`first_home_buyer`).
 */
export function phraseTerms(text: string, max = 6): string[] {
  const words = (text.toLowerCase().match(/[a-z][a-z0-9]+/g) ?? []).filter(
    (w) => w.length > 2 && !FILLER.has(w),
  );
  const out: string[] = [];
  for (const n of [3, 2])
    for (let i = 0; i + n <= words.length; i++) {
      const part = words.slice(i, i + n);
      out.push(part.join(""), part.join("_"));
    }
  return [...new Set(out)].slice(0, max);
}

/** The names the old code uses around a rule (its identifiers, lower case), the longest first. */
export function oldCodeWords(
  chunk: Pick<Chunk, "parts">,
  rule: StudioLegacyRule,
  max = 6,
): string[] {
  const at = rule.code;
  const line = at?.line;
  if (!at || !line) return [];
  const part = chunk.parts.find((p) => p.path === at.path && p.from <= line && p.to >= line);
  if (!part) return [];
  const lines = part.text.split("\n");
  const k = line - part.from;
  const near = lines.slice(Math.max(0, k - OLD_AROUND), k + OLD_AROUND + 1).join("\n");
  const ids = (near.match(/[A-Za-z_][A-Za-z0-9_]{4,}/g) ?? [])
    .filter((w) => /[a-z][A-Z]|_/.test(w) && !CODE_WORDS.has(w.toLowerCase()))
    .map((w) => w.toLowerCase());
  return [...new Set(ids)].sort((a, b) => b.length - a.length).slice(0, max);
}

/**
 * What to search the new app by for one rule: its own words, its phrases as code would name them,
 * the names beside it in the old code, and the extra names an agent gave for it.
 */
export function ruleQuery(
  rule: StudioLegacyRule,
  chunk?: Pick<Chunk, "parts">,
  names: string[] = [],
): string[] {
  const text = rule.newStatement ?? rule.statement;
  const own = wordsOf(text, 6).filter((w) => !FILLER.has(w));
  const more = wordsOf(names.join(" "), 6);
  return [
    ...new Set([
      ...own,
      ...phraseTerms(text, 4),
      ...(chunk ? oldCodeWords(chunk, rule, 4) : []),
      ...names.map((n) => n.toLowerCase()).filter((n) => /^[a-z0-9_]{5,}$/.test(n)),
      ...more,
    ]),
  ].slice(0, 16);
}

/** Where a capability's code is, by the code evidence on it and the code read's entry for it. */
export function ownRefs(doc: StudioDoc, cap: StudioCapability): string[] {
  const ids = new Set(cap.evidence);
  return [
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
  const paths = ownRefs(doc, cap).map((r) => r.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, ""));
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
  const own: string[] = [];
  let chars = 0;
  for (const ref of ownRefs(doc, cap)) {
    if (shown.size >= OWN_FILES) break;
    const path = ref.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "");
    if (shown.has(path) || !newAppFile(path)) continue;
    const f = fileText(project, ref);
    if (!f || chars + f.text.length > OWN_MAX) continue;
    shown.add(f.path);
    own.push(`### ${f.path}\n${f.text}`);
    chars += f.text.length;
  }
  const queries = [
    ...chunk.rules.map((r) => ruleQuery(r, chunk)),
    ...chunk.features.map((f) => wordsOf(`${f.name} ${f.summary}`, 6)),
  ];
  const { units, prefer } = searchScope(doc, cap);
  const found = await searchCodeEach(project, units, queries, {
    per: PER_RULE,
    maxChars: NEW_PER_PART - chars,
    prefer,
    data: true,
    accept: (path) => newAppFile(path) && !shown.has(path),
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
