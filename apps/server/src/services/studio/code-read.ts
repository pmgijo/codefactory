import { existsSync } from "node:fs";
import { join } from "node:path";
import type { StudioAppProfile, StudioCodeItem, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { fileOf } from "./area-scope";
import { type Asked, askJson, eachLimited } from "./ask";
import { confirmUnfinished } from "./code-confirm";
import { filesUnder, type Piece, piecesOf } from "./folders";
import { readInventoryOf } from "./inventory";
import { someText, text, upTo } from "./lenient";
import { readText } from "./material";
import type { StudioService } from "./studio-service";

/**
 * Reading one part of the codebase whole: its files go to agents in pieces, a folder's files
 * together, until every code file is read. What an agent said of a piece is saved in the
 * database, so reading again asks only about the pieces whose code changed. The lists of screens, endpoints and data come from the files themselves
 * (`inventory.ts`); the agents say what the code does for its users and what is unfinished.
 */

const BATCH_LANES = 3;
/** Shared code with nothing of its own for users is only skimmed. */
const SUPPORT_BATCHES = 1;

const Item = z.object({ name: someText(300), at: text(300).default("") });

const BatchAnswer = z.object({
  purpose: text(1_000).default(""),
  features: upTo(Item, 60).default([]),
  unfinished: upTo(Item, 30).default([]),
  screens: upTo(Item, 60).default([]),
  endpoints: upTo(Item, 80).default([]),
  entities: upTo(Item, 60).default([]),
  integrations: upTo(Item, 30).default([]),
  dependsOn: upTo(someText(200), 30).default([]),
  terms: upTo(someText(100), 40).default([]),
});
type BatchAnswer = z.infer<typeof BatchAnswer>;

export const READ_SYSTEM = [
  "You map one part of a codebase for a product team, from its files.",
  "Answer with one JSON object and nothing else.",
].join(" ");

function batchPrompt(readme: string, b: Piece): string {
  return [
    "Read these files of a product: what they already do for its users, and what is unfinished.",
    "",
    '- "purpose": two sentences on what this part does, for its users.',
    '- "features": each thing a person can do or see that really works in this code, named as they would say it, with "at" as path:line.',
    '- "unfinished": what a person would run into that doesn\'t work: a button that does nothing, a page with placeholder or made-up data, a step left for later, a call to something that isn\'t there. "name" says in one short sentence (under 200 characters) what doesn\'t work and for whom; "at" is path:line. Only what the code itself plainly shows, in what people use: not sample, seed or test data, not a comment or note saying something is not built, not something that may be in files that were not given, not missing polish, tests, or ideas for more.',
    '- "screens", "endpoints", "entities": the pages, the APIs and jobs, and the stored data these files define.',
    '- "integrations": outside systems they call. "dependsOn": other parts of the repository they use, by folder. "terms": the business words they use.',
    "Leave a list empty rather than guess.",
    "",
    'Answer as {"purpose", "features": [{"name", "at"}], "unfinished": [{"name", "at"}], "screens": [], "endpoints": [], "entities": [], "integrations": [], "dependsOn": [], "terms": []}.',
    "",
    readme ? `## README\n${readme}\n` : "",
    "## The files (line numbers before each |)",
    b.text,
  ].join("\n");
}

const same = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function joinItems(lists: StudioCodeItem[][], max: number): StudioCodeItem[] {
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((i) => {
      const k = same(i.name);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}

const joinWords = (lists: string[][], max: number) => [...new Set(lists.flat())].slice(0, max);

export type UnitRead = Pick<
  StudioAppProfile,
  | "purpose"
  | "features"
  | "screens"
  | "endpoints"
  | "entities"
  | "unfinished"
  | "integrations"
  | "dependsOn"
  | "terms"
  | "support"
  | "codeFiles"
  | "filesRead"
>;

/** Read one unit; `onBatch` is told after each batch how far it got. */
export async function readUnit(
  studio: StudioService,
  projectId: string,
  root: string,
  unit: string,
  part: { folders: string[]; files: string[] },
  onUsage: (u: StudioUsage) => void,
  onBatch: (done: number, of: number) => void,
): Promise<Asked<UnitRead> & { changed: string[] }> {
  const code = part.files;
  // The whole app is listed even when only some of it is read: its links lead all over it.
  const app = part.folders.length > 0 ? unit.replace(/ \([^(]*\)( \d+)?$/, "") : unit;
  const dir = existsSync(join(root, app)) ? app : ".";
  const all = await readInventoryOf(root, filesUnder(root, dir));
  const mine = new Set(code);
  const here = (items: StudioCodeItem[]) => items.filter((i) => mine.has(fileOf(i.at)));
  const found = {
    screens: here(all.screens),
    endpoints: here(all.endpoints),
    entities: here(all.entities),
    deadLinks: here(all.deadLinks),
  };
  const holds = found.screens.length + found.endpoints.length + found.entities.length;
  // A package of helpers or UI parts gives users nothing by itself: it is skimmed, not mapped.
  const support = holds === 0 && /^(packages|libs?|shared|common|tooling|config)\//.test(unit);
  const pieces = piecesOf(root, code);
  const parts = support ? pieces.slice(0, SUPPORT_BATCHES) : pieces;
  const readme =
    ["README.md", "readme.md", "README"]
      .map((n) => join(root, dir, n))
      .filter((p) => existsSync(p))
      .map((p) => readText(p, 3_000))
      .find((t) => t) ?? "";
  if (parts.length === 0) {
    return {
      ok: true,
      changed: [],
      data: { ...EMPTY, ...listsOf(found), support: true, codeFiles: code.length },
    };
  }
  const answers: (BatchAnswer | null)[] = parts.map(() => null);
  let error = "";
  // Files whose saved reading no longer held: what rests on them is worth another look.
  const changed = new Set(code);
  let done = 0;
  await eachLimited(parts, BATCH_LANES, async (b, i) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.codebase",
      READ_SYSTEM,
      batchPrompt(i === 0 ? readme : "", b),
      BatchAnswer,
      {
        onUsage,
        reuse: true,
        onReuse: () => {
          for (const f of b.files) changed.delete(f);
        },
      },
    );
    if (asked.ok) answers[i] = asked.data;
    else error = asked.error;
    onBatch(++done, parts.length);
  });
  const claims = joinItems(
    answers.map((a) => a?.unfinished ?? []),
    200,
  );
  const unfinished = support
    ? []
    : [
        ...found.deadLinks,
        ...(await confirmUnfinished(studio, projectId, root, claims, onUsage)),
      ].slice(0, 200);
  const got = answers.filter((a): a is BatchAnswer => a !== null);
  if (got.length === 0)
    return { ok: false, error: error || "Nothing could be read", changed: [...changed] };
  // An agent's own list stands in only where the files' conventions showed nothing.
  const list = (k: "screens" | "endpoints" | "entities", max: number) =>
    found[k].length > 0 || support
      ? found[k]
      : joinItems(
          got.map((a) => a[k]),
          max,
        );
  return {
    ok: true,
    changed: [...changed],
    data: {
      purpose: got.find((a) => a.purpose)?.purpose ?? "",
      features: support
        ? []
        : joinItems(
            got.map((a) => a.features),
            300,
          ),
      // Found by other checks too, whose lines can run long: kept within the record's limit.
      unfinished: unfinished.map((u) => ({
        ...u,
        name: u.name.slice(0, 300),
        at: u.at.slice(0, 300),
      })),
      screens: list("screens", 300),
      endpoints: list("endpoints", 400),
      entities: list("entities", 300),
      integrations: joinItems(
        got.map((a) => a.integrations),
        30,
      ),
      dependsOn: joinWords(
        got.map((a) => a.dependsOn),
        30,
      ),
      terms: joinWords(
        got.map((a) => a.terms),
        40,
      ),
      support,
      codeFiles: code.length,
      filesRead: new Set(parts.flatMap((p, i) => (answers[i] ? p.files : []))).size,
    },
  };
}

const EMPTY: UnitRead = {
  purpose: "",
  features: [],
  screens: [],
  endpoints: [],
  entities: [],
  unfinished: [],
  integrations: [],
  dependsOn: [],
  terms: [],
  support: false,
  codeFiles: 0,
  filesRead: 0,
};

const listsOf = (f: Pick<UnitRead, "screens" | "endpoints" | "entities">) => ({
  screens: f.screens,
  endpoints: f.endpoints,
  entities: f.entities,
});
