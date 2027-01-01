import type { StudioCodeRef } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { type CodeSnippet, type CodeUnit, searchCodeByQuery, wordsOf } from "./code-index";
import { isProofPath } from "./parity-evidence";
import { newAppFile } from "./parity-new-side";
import type { StudioService } from "./studio-service";

/** Search hits in code only: config files and tests prove no behaviour. */
const proofOnly = (found: CodeSnippet[]) =>
  found.filter((s) => isProofPath(s.at.slice(0, s.at.lastIndexOf(":"))));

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

/** How a point's search looks: the capability's own modules first, then every module (`wide`). */
export interface PointScope {
  prefer?: string[];
  /** Fall back to every module when the own ones hold too little (default true). */
  wide?: boolean;
}

/**
 * The code a search finds for one point, code files (and the new app's seed data) only, the
 * capability's own modules first and every module after (`searchCodeByQuery`). Names the other
 * app may use for it (`ruleQuery`, `parity-terms.ts`) are searched too, after its own words.
 */
export async function pointCode(
  root: string,
  index: CodeUnit[],
  what: { subject: string; says: string; terms?: string[] },
  scope: PointScope = {},
): Promise<CodeSnippet[]> {
  const own = wordsOf(`${what.subject} ${what.says}`, 10);
  const extra = (what.terms ?? []).map((t) => t.toLowerCase()).filter((w) => !own.includes(w));
  const isNew = index.length > 0;
  const found = proofOnly(
    await searchCodeByQuery(root, index, [...own, ...extra].slice(0, 18), {
      prefer: isNew ? scope.prefer : [],
      wide: scope.wide ?? true,
      data: isNew,
      accept: isNew ? newAppFile : undefined,
      per: 12,
    }),
  );
  let chars = 0;
  return found.filter((s) => {
    chars += s.text.length;
    return chars <= POINT_CHARS;
  });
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
  const found = opts.found ?? (await pointCode(root, index, what));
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
