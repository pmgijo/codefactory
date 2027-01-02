import { extname, isAbsolute, join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import type { StudioCodeClue, StudioDoc } from "@codefactory/contracts";
import { codeStatus } from "./codebase";
import { placeholdersIn } from "./dead-ends";
import { filesUnder, inFolders } from "./folders";
import { fileScreen, isTestFile, readInventoryOf } from "./inventory";
import { readText } from "./material";

/**
 * Spots in the product's screens that look started and not finished, for the vision brainstorm to
 * ask the person about. They come from the files themselves, without an agent, so they are there
 * before the code has been read; once it has, what that reading found unfinished is added.
 */

const UI = new Set([".tsx", ".jsx", ".vue", ".svelte", ".astro", ".html"]);
const FILE_MAX = 200_000;
/** Screens looked at; a larger product is worked through by area anyway. */
const FILES_MAX = 4_000;
/** Clues the brainstorm gets, the clearest kinds first. */
const CLUES_MAX = 30;
/** Of what reading the code found unfinished. */
const READ_MAX = 15;
const KEPT_MS = 5 * 60_000;

const words = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** What a page shows when it is only a few plain words, or null when there is more to it. */
function onlyShows(source: string): string | null {
  const markup = /\breturn\s*\(?\s*(<[\s\S]*>)\s*\)?\s*;?\s*\}/.exec(source)?.[1];
  if (!markup || /[{}]/.test(markup)) return null;
  // A component, or anything to press, fill in or look at, is content.
  if (/<(?:[A-Z]|(?:a|img|input|form|button|select|table|video|iframe|svg|ul|ol)\b)/.test(markup))
    return null;
  const said = words(markup);
  // A page people only pass through is meant to say little.
  if (/redirect|refresh|loading|signing|wait/i.test(said)) return null;
  return said.split(" ").length <= 5 ? said : null;
}

const COMMENT = /^\s*(?:\{\/\*\s*(.+?)\s*\*\/\}|<!--\s*(.+?)\s*-->)\s*$/;
/** Notes for tools and people about the code, which stand for nothing on the screen. */
const NOTE = /^(?:end\b|clos|\/|eslint|prettier|biome|@|todo\b|fixme\b|\w+-(?:ignore|disable))/i;
/** A widget's own name as its only text. */
const STAND_IN =
  /<(p|div)>\s*(Table|Chart|Graph|List|Calendar|Placeholder|Content|Form)(?: (?:goes )?here)?\s*<\/\1>/i;
const SAMPLE = /\{\s*((?:sample|dummy|mock|fake)[A-Z_]\w*(?:s|Data|List|User|Item))\b/;

/** The clues in one screen's file, by how plainly each shows something missing. */
export function cluesIn(file: string, source: string): (StudioCodeClue & { rank: number })[] {
  const out: (StudioCodeClue & { rank: number })[] = [];
  const add = (rank: number, line: number, says: string) =>
    out.push({ rank, at: `${file}:${line}`, says: says.slice(0, 300) });
  const screen = fileScreen(file);
  const said = screen ? onlyShows(source) : null;
  if (screen && said !== null)
    add(0, 1, `the page ${screen} shows ${said ? `only the words "${said}"` : "nothing"}`);
  const lines = source.split("\n");
  lines.forEach((line, i) => {
    const comment = COMMENT.exec(line);
    if (comment) {
      const label = comment[1] ?? comment[2] ?? "";
      if (/^<\w/.test(label)) {
        const hidden = words(label);
        if (/[a-z]/i.test(hidden) && hidden.length <= 60 && !/[{}]/.test(hidden))
          add(3, i + 1, `a part of the screen is switched off: "${hidden}"`);
        return;
      }
      // A label with nothing under it before its box closes: the place is there, the thing isn't.
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (/^\s*<\//.test(next ?? "") && label.split(/\s+/).length <= 3 && /[a-z]/i.test(label))
        if (!NOTE.test(label)) add(2, i + 1, `an empty place in the screen is labelled "${label}"`);
      return;
    }
    const standIn = STAND_IN.exec(line)?.[2];
    if (standIn) add(1, i + 1, `the screen shows the word "${standIn}" where the real one belongs`);
    if (/lorem ipsum/i.test(line)) add(1, i + 1, "the screen shows filler text");
    const sample = /^\s*(?:import|export)\b/.test(line) ? null : SAMPLE.exec(line)?.[1];
    if (sample) add(1, i + 1, `the screen shows made-up data (${sample}) instead of real data`);
  });
  for (const s of placeholdersIn(file, source)) add(1, s.line, `the screen ${s.says}`);
  return out;
}

const kept = new Map<string, { at: number; clues: StudioCodeClue[] }>();

async function readClues(root: string, skip: string[]): Promise<StudioCodeClue[]> {
  const files = filesUnder(root).filter((f) => !isTestFile(f) && !inFolders(skip, f));
  const screens = files.filter((f) => UI.has(extname(f).toLowerCase()));
  const found: (StudioCodeClue & { rank: number })[] = [];
  let n = 0;
  for (const f of screens.slice(0, FILES_MAX)) {
    if (++n % 60 === 0) await breathe();
    found.push(...cluesIn(f, readText(join(root, f), FILE_MAX)));
  }
  // Whether a link is dead takes every page there is, so only where all files can be read.
  if (files.length <= FILES_MAX) {
    const { deadLinks } = await readInventoryOf(root, files);
    for (const l of deadLinks)
      if (!/(^|\/)scripts\//.test(l.at)) found.push({ rank: 2, at: l.at, says: l.name });
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .slice(0, CLUES_MAX)
    .map(({ at, says }) => ({ at, says }));
}

/** What looks unfinished in the project's code; empty when there is no real code yet. */
export async function codeClues(root: string, doc: StudioDoc): Promise<StudioCodeClue[]> {
  if (!codeStatus(root).real) return [];
  // An old app kept in the same repository isn't what is being built.
  const old = doc.sources
    .filter((s) => s.kind === "legacy" && s.path && !isAbsolute(s.path))
    .map((s) => s.path.replace(/^\.\//, "").replace(/\/$/, ""));
  const key = `${root}\n${old.join("\n")}`;
  const hit = kept.get(key);
  const fresh = hit && Date.now() - hit.at < KEPT_MS ? hit.clues : null;
  const clues = fresh ?? (await readClues(root, old));
  if (!fresh) kept.set(key, { at: Date.now(), clues });
  const read = (doc.codebase?.asIs ?? [])
    .flatMap((d) => d.capabilities)
    .flatMap((c) =>
      c.unfinished.map((u) => ({ at: c.at[0] ?? c.name, says: `${c.name}: ${u}`.slice(0, 300) })),
    );
  return [...clues, ...read.slice(0, READ_MAX)];
}
