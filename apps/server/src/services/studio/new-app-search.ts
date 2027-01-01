import type { StudioCodeRef } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import {
  type CodeSnippet,
  type CodeUnit,
  searchCodeByQuery,
  searchCodeWide,
  wordsOf,
} from "./code-index";
import { isProofPath, NEW_DATA } from "./parity-evidence";
import { newAppFile, phraseTerms } from "./parity-new-side";
import type { StudioService } from "./studio-service";

/** Search hits in code only (and, in the new app, its seed data): config and tests prove nothing. */
const proofOnly = (found: CodeSnippet[], newApp: boolean) =>
  found.filter((s) => {
    const path = s.at.slice(0, s.at.lastIndexOf(":"));
    return isProofPath(path) || (newApp && NEW_DATA.test(path));
  });

const Found = z.object({
  found: z.boolean().catch(false),
  same: z.boolean().catch(false),
  at: z.string().nullable().catch(null),
  says: z.string().catch(""),
});

/** What a search of the whole new app found for something the old app does. */
export type NewAppSearch = {
  found: boolean;
  /** It does it with the same outcome for the person. */
  same: boolean;
  at: StudioCodeRef | null;
  says: string;
};

const SYSTEM =
  "You check whether a new app already does something its old app does, from code a search found. Answer with one JSON object and nothing else.";

export interface SearchOptions {
  /** Ask again even where an answer is saved (the person's Recompare). */
  fresh?: boolean;
  /** Answer only from a saved answer, asking no agent; null when none is saved. */
  savedOnly?: boolean;
  /** What the search found, when it was already run. */
  found?: CodeSnippet[];
}

/** The most code one point's search answers. */
const POINT_CHARS = 30_000;

/**
 * The code a search finds for one point: its words, its subject's phrases as code would name them
 * and the names the other app may use for it (`parity-terms.ts`), code files only. In the new app
 * its seed data counts too, and a per-query search of every module, the capability's own first,
 * adds its best hits ahead of the rest. Up to 10 places.
 */
export async function pointCode(
  root: string,
  index: CodeUnit[],
  what: { subject: string; says: string; terms?: string[] },
  newApp = false,
  prefer: string[] = [],
): Promise<CodeSnippet[]> {
  const terms = [
    ...new Set([
      ...wordsOf(`${what.subject} ${what.says}`, 10),
      ...phraseTerms(what.subject),
      ...(what.terms ?? []).map((t) => t.toLowerCase()),
    ]),
  ];
  const wide = proofOnly(
    await searchCodeWide(root, index, terms, undefined, newApp ? NEW_DATA : undefined),
    newApp,
  );
  const first = newApp
    ? ((
        await searchCodeByQuery(root, index, [terms], {
          per: 5,
          accept: newAppFile,
          prefer,
          data: NEW_DATA,
        })
      )[0] ?? [])
    : [];
  const seen = new Set<string>();
  let chars = 0;
  return [...first.map((h) => ({ at: h.at, text: h.text })), ...wide]
    .filter((s) => {
      if (seen.has(s.at)) return false;
      seen.add(s.at);
      chars += s.text.length;
      return chars <= POINT_CHARS;
    })
    .slice(0, 10);
}

/** Where a found place points, when it is one of the files the search found. */
export function foundAt(found: CodeSnippet[], at: string | null): StudioCodeRef | null {
  const files = new Set(found.map((s) => s.at.slice(0, s.at.lastIndexOf(":"))));
  const m = at?.trim().match(/^(.+?)(?::(\d+))?$/);
  return m?.[1] && files.has(m[1]) ? { path: m[1], line: m[2] ? Number(m[2]) : null } : null;
}

/**
 * Look for something the old app does anywhere in the new app: a plain text search over the whole
 * app first, and an agent reads only what it found. Nothing found is an answer on its own (no
 * agent is asked); null when the agent couldn't answer.
 */
export async function searchNewApp(
  studio: StudioService,
  projectId: string,
  root: string,
  index: CodeUnit[],
  what: { subject: string; says: string },
  opts: SearchOptions = {},
): Promise<NewAppSearch | null> {
  const { fresh = false, savedOnly = false } = opts;
  // Every app and module, the best-named first, with enough lines around each hit to read the
  // rule's body; a few files at a time, so the server keeps answering while it runs.
  const found = opts.found ?? (await pointCode(root, index, what, true));
  if (found.length === 0) return { found: false, same: false, at: null, says: "" };
  const asked = await askJson(
    studio,
    projectId,
    "studio.search.new",
    SYSTEM,
    [
      `The old app does this: ${what.subject}${what.says ? `: ${what.says}` : ""}`,
      "A search of the whole new app found the code below. Does any of it do the same job?",
      'Set "found" to true only when the code plainly does it, and "same" to true when it does it with the same outcome for the person. "at" is "path:line" of where it does it (one of the places below), or null. "says" is one plain sentence on what the new app does.',
      'Check the conditions too, such as who owns a record before a replace-style step changes it: doing the job without the old app\'s conditions is not the same. When it does only part of the job, "found" is true and "same" false, and "says" names the part that is missing.',
      'It may do the job another way, through another service or endpoint than the old app used: that counts as found. "at" must be a file that does it, not a test. Say no number you didn\'t count in the code below.',
      "",
      'Answer as {"found", "same", "at", "says"}.',
      "",
      "## Code the search found",
      ...found.map((s) => `${s.at}\n${s.text}`),
    ].join("\n"),
    Found,
    { reuse: true, fresh, savedOnly },
  );
  if (!asked.ok) return null;
  const a = asked.data;
  // Only a place the search really found counts, so a made-up path never stands as evidence.
  const at = foundAt(found, a.at);
  return { found: a.found, same: a.found && a.same, at, says: a.says.trim().slice(0, 1_000) };
}

/**
 * The same for a point the compare read as only in the new app: a search of the whole old app,
 * so a point the old app does in code the compare wasn't given is found and compared.
 */
export async function searchOldApp(
  studio: StudioService,
  projectId: string,
  root: string,
  what: { subject: string; says: string },
  opts: SearchOptions = {},
): Promise<NewAppSearch | null> {
  const { fresh = false, savedOnly = false } = opts;
  const found = opts.found ?? (await pointCode(root, [], what));
  if (found.length === 0) return { found: false, same: false, at: null, says: "" };
  const asked = await askJson(
    studio,
    projectId,
    "studio.search.old",
    OLD_SYSTEM,
    [
      `The new app does this: ${what.subject}${what.says ? `: ${what.says}` : ""}`,
      "A search of the whole old app found the code below. Did the old app do the same job?",
      'Set "found" to true only when the code plainly does it, and "same" to true when the new app does it with the same outcome for the person. "at" is "path:line" of where the old app does it (one of the places below; a file that does it, not a config file or a test), or null. "says" is one plain sentence on what the old app does. Say no number you didn\'t count in the code below.',
      "",
      'Answer as {"found", "same", "at", "says"}.',
      "",
      "## Code the search found",
      ...found.map((s) => `${s.at}\n${s.text}`),
    ].join("\n"),
    Found,
    { reuse: true, fresh, savedOnly },
  );
  if (!asked.ok) return null;
  const a = asked.data;
  const at = foundAt(found, a.at);
  return { found: a.found, same: a.found && a.same, at, says: a.says.trim().slice(0, 1_000) };
}

const OLD_SYSTEM =
  "You check whether an old app already did something its new app does, from code a search found. Answer with one JSON object and nothing else.";
