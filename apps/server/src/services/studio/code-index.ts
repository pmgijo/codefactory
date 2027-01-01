import { realpathSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { StudioAppProfile, StudioCapability, StudioEvidence } from "@codefactory/contracts";
import { CODE_EXT } from "./legacy-files";
import { codeLine, readText, walk } from "./material";
import { isSeedPath } from "./parity-evidence";

/**
 * A capability's code check, without reading the whole repository: pick the units (apps,
 * packages, modules; `units.ts`) whose profiles match the capability and its evidence, then the
 * lines in their files that match, read with line numbers so the panel can cite file:line.
 */

/** A unit to search, with what its profile says about it. */
export interface CodeUnit {
  module: string;
  about: string;
  /** Its folders, when it is only some of an app (`folders.ts`). */
  folders?: string[];
}

export interface CodeSnippet {
  /** `path:line`, relative to the project. */
  at: string;
  text: string;
}

const SEARCH_MODULES = 4;
const SEARCH_FILES = 600;
const SNIPPETS = 12;
const SNIPPETS_MAX_CHARS = 18_000;
const SEARCHABLE = new Set([...CODE_EXT].filter((e) => ![".md", ".txt", ".json"].includes(e)));

/** The units to search, from the profiles: each with its purpose, features, screens, endpoints, data, terms. */
export function unitsOf(profiles: StudioAppProfile[]): CodeUnit[] {
  return profiles.map((p) => ({
    module: p.module,
    folders: p.folders,
    about: [
      p.purpose,
      ...[...p.features, ...p.screens, ...p.endpoints, ...p.entities].map((i) => i.name),
      ...p.terms,
    ].join(" "),
  }));
}

const STOP = new Set(
  "the and for with that this from into when then than have has are was were will would should could their there what which who whom each must need needs over under about after before more most some such only also able like make made using used user users system data page view list item items".split(
    " ",
  ),
);

/** The words to search for: the capability's name and summary, and its evidence's claims. */
export function searchTerms(cap: StudioCapability, evidence: StudioEvidence[]): string[] {
  const count = new Map<string, number>();
  const add = (text: string, weight: number) => {
    for (const w of text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []) {
      if (!STOP.has(w)) count.set(w, (count.get(w) ?? 0) + weight);
    }
  };
  add(cap.name, 4);
  add(cap.summary, 2);
  for (const e of evidence) add(e.claim, 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([w]) => w);
}

/** Identifiers split at their humps ("verifyIncome", "MAX_LOAN_TERM"), so each word is searched. */
const splitHumps = (text: string) =>
  text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");

/** The words of a text worth searching for, the most frequent first. */
export function wordsOf(text: string, max: number): string[] {
  const count = new Map<string, number>();
  for (const w of splitHumps(text)
    .toLowerCase()
    .match(/[a-z][a-z0-9]{3,}/g) ?? [])
    if (!STOP.has(w)) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([w]) => w);
}

/**
 * The code that matches `terms`: the best modules by name, description and paths, then the best
 * lines in their files, each with a few lines around it, numbered.
 */
export function searchCode(root: string, index: CodeUnit[], terms: string[]): CodeSnippet[] {
  const s = searchPlan(root, index, terms);
  if (!s) return [];
  for (const file of s.files) s.scan(file);
  return s.finish();
}

/**
 * `searchCode`, answering the same, but reading the files a few at a time so the server keeps
 * answering between them: for searches that run many times in a row, as a compare does.
 */
export async function searchCodeAsync(
  root: string,
  index: CodeUnit[],
  terms: string[],
): Promise<CodeSnippet[]> {
  const s = searchPlan(root, index, terms);
  if (!s) return [];
  for (let i = 0; i < s.files.length; i++) {
    if (i % 20 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    s.scan(s.files[i] as string);
  }
  return s.finish();
}

/**
 * The same search over every module, the best-matching ones first, up to `maxFiles` files in all:
 * for a check that must not miss code in a module whose name says nothing about it.
 */
export async function searchCodeWide(
  root: string,
  index: CodeUnit[],
  terms: string[],
  maxFiles = 4_000,
): Promise<CodeSnippet[]> {
  // With no units (an old app read as one folder), the whole folder is one.
  const units = index.length > 0 ? index : [{ module: ".", about: "" }];
  const s = searchPlan(root, units, terms, { everywhere: true, maxFiles, around: 12 });
  if (!s) return [];
  for (let i = 0; i < s.files.length; i++) {
    if (i % 20 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    s.scan(s.files[i] as string);
  }
  return s.finish();
}

/** Options of the searches over every module that a compare runs. */
export interface EachOptions {
  /** Hits kept per query, each from another file. */
  per: number;
  /** Characters of code answered in all (`searchCodeEach`) or per query (`searchCodeByQueries`). */
  maxChars: number;
  maxFiles?: number;
  /** Modules to read first, whose hits rank a little higher: the capability's own (`inOwn`). */
  prefer?: string[];
  /** Which files may be answered, by path (say, code and seed data, no built or vendored files). */
  accept?: (path: string) => boolean;
  /** Read seed data files too (statuses, types, reference values the app loads). */
  data?: boolean;
}

/** What a hit in one of the preferred modules gains: it is the capability's own code. */
const OWN_BONUS = 1.5;

/** Whether a path lies in one of the modules (folders) given. */
export function inOwn(path: string, modules: string[] = []): boolean {
  return modules.some((m) => {
    const root = m.replace(/\/?\*$/, "").replace(/\/+$/, "");
    return root === "." || root === "" || path === root || path.startsWith(`${root}/`);
  });
}

/**
 * Many searches in one pass over every module: each query (a rule's own words, say) keeps its
 * best `per` hits from different files, each answered with its own hits. Reads each file once
 * however many queries there are. A hit on rare words ranks above one on words found in most
 * files, so a rule's own names beat the words every file uses; a hit in a preferred module gains a
 * bonus.
 */
export async function searchCodeByQueries(
  root: string,
  index: CodeUnit[],
  queries: string[][],
  opts: EachOptions,
): Promise<CodeSnippet[][]> {
  const asked = queries.map((q) => [...new Set(q)].filter((t) => t.length > 2));
  const all = [...new Set(asked.flat())];
  const units = index.length > 0 ? index : [{ module: ".", about: "" }];
  const plan = searchPlan(root, units, all, {
    everywhere: true,
    maxFiles: opts.maxFiles ?? 4_000,
    around: 12,
    data: opts.data ?? false,
    prefer: opts.prefer ?? [],
  });
  if (!plan) return asked.map(() => []);
  const base = realpathSync(root);
  type Hit = {
    at: string;
    file: string;
    score: number;
    terms: string[];
    bonus: number;
    text: string;
  };
  const best: Hit[][] = asked.map(() => []);
  // More are kept while reading than answered: the final order weighs rare words above common ones,
  // which is only known once every file was read.
  const room = opts.per * 4;
  const keep = (k: number, hit: Hit) => {
    const list = best[k] as Hit[];
    const same = list.findIndex((h) => h.file === hit.file);
    if (same >= 0) {
      if ((list[same]?.score ?? 0) >= hit.score) return;
      list.splice(same, 1);
    }
    list.push(hit);
    list.sort((a, b) => b.score - a.score);
    if (list.length > room) list.length = room;
  };
  // In how many files each word shows: a word in every file tells little about where a rule is.
  const filesWith = new Map<string, number>();
  for (let n = 0; n < plan.files.length; n++) {
    if (n % 20 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const file = plan.files[n] as string;
    const path = rel(base, file);
    if (opts.accept && !opts.accept(path)) continue;
    const lines = readText(file, 60_000).split("\n");
    const lower = lines.map((l) => l.toLowerCase());
    const whole = lower.join("\n");
    for (const w of all) if (whole.includes(w)) filesWith.set(w, (filesWith.get(w) ?? 0) + 1);
    const own = inOwn(path, opts.prefer) ? OWN_BONUS : 0;
    asked.forEach((q, k) => {
      if (q.length === 0) return;
      const need = Math.min(2, q.length);
      const pathScore = q.reduce((m, w) => m + (path.toLowerCase().includes(w) ? 1 : 0), 0);
      let top = { i: -1, score: 0 };
      lower.forEach((l, i) => {
        const score = q.reduce((m, w) => m + (l.includes(w) ? 1 : 0), 0);
        if (score >= need && score > top.score) top = { i, score };
      });
      if (top.i < 0) return;
      const terms = q.filter((w) => lower[top.i]?.includes(w));
      const from = Math.max(0, top.i - 12);
      const text = lines
        .slice(from, top.i + 13)
        .map((l, j) => `${from + j + 1}: ${codeLine(l)}`)
        .join("\n");
      keep(k, {
        at: `${path}:${top.i + 1}`,
        file: path,
        score: top.score * 2 + pathScore + own,
        terms,
        bonus: pathScore + own,
        text,
      });
    });
  }
  // Rare words count for more (a weight from 1 for a word in every file up to about 1 + ln(files)).
  const read = Math.max(1, plan.files.length);
  const weight = (w: string) => 1 + Math.log(read / Math.max(1, filesWith.get(w) ?? 1));
  return best.map((list) => {
    for (const h of list) h.score = h.terms.reduce((m, w) => m + weight(w), 0) * 2 + h.bonus;
    list.sort((a, b) => b.score - a.score);
    let chars = 0;
    return list
      .slice(0, opts.per)
      .filter((h) => {
        if (chars + h.text.length > opts.maxChars) return false;
        chars += h.text.length;
        return true;
      })
      .map((h) => ({ at: h.at, text: h.text }));
  });
}

/**
 * `searchCodeByQueries` as one list: the hits taken a query at a time, so each query gets its best
 * one in before any gets a second, up to `maxChars` in all.
 */
export async function searchCodeEach(
  root: string,
  index: CodeUnit[],
  queries: string[][],
  opts: EachOptions,
): Promise<CodeSnippet[]> {
  const lists = await searchCodeByQueries(root, index, queries, {
    ...opts,
    maxChars: Number.POSITIVE_INFINITY,
  });
  const out: CodeSnippet[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (let round = 0; round < opts.per; round++)
    for (const list of lists) {
      const h = list[round];
      if (!h || seen.has(h.at) || chars + h.text.length > opts.maxChars) continue;
      seen.add(h.at);
      out.push(h);
      chars += h.text.length;
    }
  return out;
}

/**
 * One query, the capability's own modules first (`planFirst`): what they hold is answered first,
 * and a search of every module (`wide`) fills the rest when they hold too little, so a rule done in
 * a module whose name says nothing about it is still found.
 */
export async function searchCodeByQuery(
  root: string,
  index: CodeUnit[],
  terms: string[],
  opts: {
    prefer?: string[];
    wide?: boolean;
    accept?: (path: string) => boolean;
    data?: boolean;
    per?: number;
  } = {},
): Promise<CodeSnippet[]> {
  const per = opts.per ?? 8;
  const planFirst = (opts.prefer ?? []).filter(Boolean);
  const take = async (units: CodeUnit[]) =>
    (
      await searchCodeByQueries(root, units, [terms], {
        per,
        maxChars: Number.POSITIVE_INFINITY,
        accept: opts.accept,
        data: opts.data,
        prefer: planFirst,
      })
    )[0] ?? [];
  const own = planFirst.length ? await take(planFirst.map((m) => ({ module: m, about: "" }))) : [];
  if (own.length >= per || opts.wide === false) return own;
  const seen = new Set(own.map((s) => s.at.slice(0, s.at.lastIndexOf(":"))));
  const rest = (await take(index)).filter((s) => !seen.has(s.at.slice(0, s.at.lastIndexOf(":"))));
  return [...own, ...rest].slice(0, per);
}

/** The files a search reads, in order, how to score one, and how to pick the best lines. */
function searchPlan(
  root: string,
  index: CodeUnit[],
  terms: string[],
  /**
   * Every module, up to `maxFiles` files, with `around` lines each side of a hit (rule bodies);
   * `data` reads seed data files too, and `prefer` modules are read first.
   */
  wide: {
    everywhere: boolean;
    maxFiles: number;
    around: number;
    data?: boolean;
    prefer?: string[];
  } | null = null,
) {
  if (terms.length === 0) return null;
  const base = realpathSync(root);
  const hits = (text: string) => {
    const t = text.toLowerCase();
    return terms.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0);
  };
  const ranked = index
    .map((m) => ({ m, score: hits(m.module) * 3 + hits(m.about) }))
    .filter((x) => wide?.everywhere || x.score > 0)
    .sort((a, b) => b.score - a.score);
  const modules = (wide ? ranked : ranked.slice(0, SEARCH_MODULES)).map((x) => x.m);
  // The preferred modules (a capability's own) are read first, so a file cap never cuts them.
  if (wide?.prefer?.length)
    modules.sort(
      (a, b) => Number(inOwn(b.module, wide.prefer)) - Number(inOwn(a.module, wide.prefer)),
    );
  const found: { at: string; score: number; text: string }[] = [];
  // A small codebase is one unit: search it whole.
  const where = modules.length > 0 ? modules : index.length === 1 ? index : [];
  const dirs = new Set(
    where.flatMap((m) =>
      (m.folders?.length ? m.folders : [m.module]).map((d) => d.replace(/\/?\*$/, "") || "."),
    ),
  );
  const read = new Set<string>();
  const files: string[] = [];
  for (const module of dirs) {
    let seen = 0;
    walk(join(base, module), 8, (file, entry) => {
      if (!entry.isFile()) return true;
      // Seed data the app loads counts as what it does, whatever its format, where asked for.
      const code = SEARCHABLE.has(extname(file).toLowerCase());
      if (!code && !(wide?.data && isSeedPath(rel(base, file)))) return true;
      if (read.has(file)) return true;
      read.add(file);
      if (++seen > SEARCH_FILES || (wide && files.length >= wide.maxFiles)) return false;
      files.push(file);
      return true;
    });
  }
  const scan = (file: string) => {
    const lines = readText(file, 60_000).split("\n");
    const pathScore = hits(rel(base, file)) * 2;
    lines.forEach((line, i) => {
      const score = hits(line);
      if (score === 0 && !(pathScore > 0 && i === 0)) return;
      const near = wide?.around ?? 3;
      const from = Math.max(0, i - near);
      const text = lines
        .slice(from, i + near + 1)
        .map((l, k) => `${from + k + 1}: ${codeLine(l)}`)
        .join("\n");
      found.push({ at: `${rel(base, file)}:${i + 1}`, score: score + pathScore, text });
    });
  };
  const finish = (): CodeSnippet[] => {
    const out: CodeSnippet[] = [];
    let chars = 0;
    const per = new Map<string, number>();
    for (const f of found.sort((a, b) => b.score - a.score)) {
      const file = f.at.slice(0, f.at.lastIndexOf(":"));
      if ((per.get(file) ?? 0) >= 2) continue;
      if (out.length >= SNIPPETS || chars + f.text.length > SNIPPETS_MAX_CHARS) break;
      per.set(file, (per.get(file) ?? 0) + 1);
      out.push({ at: f.at, text: f.text });
      chars += f.text.length;
    }
    return out;
  };
  return { files, scan, finish };
}

const rel = (base: string, file: string) => relative(base, file).split(sep).join("/");
