import type { StudioCodeRef } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { type CodeUnit, searchCodeAsync, wordsOf } from "./code-index";
import type { StudioService } from "./studio-service";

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
  /** Ask again even where an answer is saved (the person's Recompare). */
  fresh = false,
): Promise<NewAppSearch | null> {
  // The search reads a few files at a time, so the server keeps answering while it runs.
  const found = await searchCodeAsync(root, index, wordsOf(`${what.subject} ${what.says}`, 8));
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
      "",
      'Answer as {"found", "same", "at", "says"}.',
      "",
      "## Code the search found",
      ...found.map((s) => `${s.at}\n${s.text}`),
    ].join("\n"),
    Found,
    { reuse: true, fresh },
  );
  if (!asked.ok) return null;
  const a = asked.data;
  // Only a place the search really found counts, so a made-up path never stands as evidence.
  const files = new Set(found.map((s) => s.at.slice(0, s.at.lastIndexOf(":"))));
  const m = a.at?.trim().match(/^(.+?)(?::(\d+))?$/);
  const at = m?.[1] && files.has(m[1]) ? { path: m[1], line: m[2] ? Number(m[2]) : null } : null;
  return { found: a.found, same: a.found && a.same, at, says: a.says.trim().slice(0, 1_000) };
}
