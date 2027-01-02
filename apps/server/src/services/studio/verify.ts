import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import {
  isTestPath,
  StudioAppProfile,
  type StudioDoc,
  type StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { searchCode, searchCodeWide, unitsOf, wordsOf } from "./code-index";
import { sampleOf } from "./folders";
import { someText, text, upTo } from "./lenient";
import { codeLine, readText } from "./material";
import { partCovers } from "./reading-parts";
import type { StudioService } from "./studio-service";

/**
 * Checking a claim against the whole codebase ("the product lacks X", "the current app does X"):
 * first an agent picks, from the full list of what the code holds, the files that would do it;
 * then another reads those files whole and judges. Not finding something is told apart from it
 * being missing: a claim the files don't settle comes back `unsure`, and never becomes work.
 */

export interface Claim {
  id: string;
  name: string;
  detail: string;
  /** The goal of the vision it is judged against, in the vision's words. */
  goal?: string;
}

export interface Verdict {
  state: "built" | "partial" | "missing" | "unsure";
  line: string;
  code: { location: string; claim: string }[];
}

const PICK_BATCH = 10;
const LANES = 6;
const FILES = 7;
const FILE_CHARS = 16_000;
const TOTAL_CHARS = 64_000;
const LIST_CHARS = 110_000;
const NAMES_CHARS = 24_000;
/** More room for what a search of every app finds, for a check that asks for it. */
const WIDE_CHARS = 32_000;

const SYSTEM = [
  "You are the codebase analyst on a product team. You check claims about a product against its code.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Pick = z.object({
  items: upTo(z.object({ id: z.string(), files: upTo(someText(400), FILES).default([]) }), 60),
});

const Judge = z.object({
  state: z.enum(["built", "partial", "missing", "unsure"]).catch("unsure"),
  line: text(600).default(""),
  code: upTo(z.object({ location: someText(300), claim: someText(600) }), 8).default([]),
  need: upTo(someText(200), 4).default([]),
});

/** Everything the code holds, a line each: features, unfinished parts, pages, endpoints, data. */
function codeList(profiles: StudioAppProfile[], words: string[]): string {
  const lines: { text: string; score: number }[] = [];
  const score = (t: string) => {
    const l = t.toLowerCase();
    return words.reduce((n, w) => n + (l.includes(w) ? 1 : 0), 0);
  };
  for (const p of profiles.filter((x) => !x.support))
    for (const [kind, items] of [
      ["does", p.features],
      ["unfinished", p.unfinished],
      ["page", p.screens],
      ["endpoint", p.endpoints],
      ["data", p.entities],
    ] as const)
      for (const i of items) {
        const t = `${kind}: ${i.name} (${i.at})`;
        lines.push({ text: t, score: score(t) });
      }
  const all = lines.map((l) => l.text).join("\n");
  if (all.length <= LIST_CHARS) return all;
  // Too much for one request: the lines that share words with the claims go first.
  let n = 0;
  return lines
    .sort((a, b) => b.score - a.score)
    .filter((l) => {
      n += l.text.length + 1;
      return n <= LIST_CHARS;
    })
    .map((l) => l.text)
    .join("\n");
}

/**
 * Pages and endpoints by name only, so a judge can see that nothing else would do it. In a large
 * codebase the parts that share words with the claim come first, and what is left out is said.
 */
function names(profiles: StudioAppProfile[], words: string[]): string {
  const parts = profiles
    .filter((p) => !p.support)
    .map((p) => {
      const list = [...p.screens, ...p.endpoints].map((i) => i.name).join(", ");
      const text = `${p.module}: ${list || "no pages or endpoints"}`;
      const l = text.toLowerCase();
      return { text, score: words.reduce((n, w) => n + (l.includes(w) ? 1 : 0), 0) };
    });
  const all = parts.map((p) => p.text).join("\n");
  if (all.length <= NAMES_CHARS) return all;
  const out: string[] = [];
  let n = 0;
  for (const p of parts.sort((x, y) => y.score - x.score)) {
    if (n + p.text.length > NAMES_CHARS) continue;
    out.push(p.text);
    n += p.text.length;
  }
  return `${out.join("\n")}\n(${parts.length - out.length} more parts of the product not listed: something may be there)`;
}

/** The outline's folders that no profile covers, as profiles that say only what they define. */
function unreadProfiles(doc: StudioDoc): StudioAppProfile[] {
  const read = doc.appProfiles.filter((p) => p.status === "done");
  return (doc.outline?.code ?? [])
    .filter((f) => {
      const sample = sampleOf(f.path);
      return !read.some((p) => partCovers(p, sample));
    })
    .map((f) =>
      StudioAppProfile.parse({
        module: f.path,
        status: "done",
        folders: [f.path],
        screens: f.screens.slice(0, 1_000),
        endpoints: f.endpoints.slice(0, 2_000),
        entities: f.entities.slice(0, 1_000),
        files: f.files,
        at: doc.updatedAt,
      }),
    );
}

/** A file whole, or the part around a line when it is long, with line numbers. */
export function fileText(root: string, ref: string): { path: string; text: string } | null {
  const m = /^(.*?)(?::(\d+)(?:-\d+)?)?$/.exec(ref.trim());
  const path = normalize(m?.[1] ?? "").replace(/^\.\//, "");
  if (!path || path.startsWith("..") || path.startsWith("/") || !existsSync(join(root, path)))
    return null;
  let lines: string[];
  try {
    lines = readText(join(root, path), 400_000).split("\n");
  } catch {
    return null;
  }
  const from = lines.join("\n").length > FILE_CHARS ? Math.max(0, Number(m?.[2] ?? 1) - 60) : 0;
  // What isn't shown is said, so a part left out is never taken for something missing.
  let out = from > 0 ? `[lines 1 to ${from} not shown]\n` : "";
  let i = from;
  for (; i < lines.length && out.length < FILE_CHARS; i++)
    out += `${i + 1}|${codeLine(lines[i] ?? "")}\n`;
  if (i < lines.length) out += `[lines ${i + 1} to ${lines.length} not shown]\n`;
  return { path, text: out };
}

/** Check each claim; `onVerdict` is told as each is settled. */
export async function verifyClaims(
  studio: StudioService,
  projectId: string,
  claims: Claim[],
  opts: {
    onUsage: (u: StudioUsage) => void;
    onVerdict: (claim: Claim, verdict: Verdict | null, error: string | null) => void;
    onStart?: (claim: Claim) => void;
    running?: () => boolean;
    /** More rules for the judge, for one caller (other callers' prompts stay as they were). */
    rules?: string[];
    /**
     * Also read what a search of every app finds, tests and back-end services first, so a path,
     * query or test behind a screen is seen before anything is called missing.
     */
    wide?: boolean;
  },
): Promise<void> {
  const root = studio.deps.project(projectId).path;
  const doc = studio.doc(projectId);
  const read = doc.appProfiles.filter((p) => p.status === "done");
  // Code no agent has read yet is known by its outline, so a claim about it is never "missing".
  const profiles = [...read, ...unreadProfiles(doc)];
  const units = unitsOf(profiles.filter((p) => !p.support));
  const groups: Claim[][] = [];
  for (let i = 0; i < claims.length; i += PICK_BATCH) groups.push(claims.slice(i, i + PICK_BATCH));
  const picked = new Map<string, string[]>();
  await eachLimited(groups, 3, async (group) => {
    if (opts.running && !opts.running()) return;
    const asked = await askJson(
      studio,
      projectId,
      "studio.verify.pick",
      SYSTEM,
      [
        "For each claim below, pick the files that would do it if this product does it: from the list of everything the code holds, up to 7 paths each (with :line where given), the ones most worth reading first. Include the page or form, the endpoint, what the endpoint accepts (its DTO or schema), the service that saves or sends it, and anything unfinished about it. An empty list only when nothing is close.",
        "",
        'Answer as {"items": [{"id", "files": ["path:line"]}]}, one per claim.',
        "",
        "## Claims",
        ...group.map((c) => `[${c.id}] ${c.name}: ${c.detail}`),
        "",
        "## Everything the code holds",
        codeList(profiles, wordsOf(group.map((c) => `${c.name} ${c.detail}`).join(" "), 40)),
      ].join("\n"),
      Pick,
      { onUsage: opts.onUsage },
    );
    if (asked.ok) for (const i of asked.data.items) picked.set(i.id, i.files);
  });
  await eachLimited(claims, LANES, async (claim) => {
    if (opts.running && !opts.running()) return;
    opts.onStart?.(claim);
    const hits = searchCode(root, units, wordsOf(`${claim.name} ${claim.detail}`, 10));
    const refs = [...(picked.get(claim.id) ?? []), ...hits.slice(0, 4).map((h) => h.at)];
    const files = new Map<string, string>();
    let chars = 0;
    for (const ref of refs) {
      const f = fileText(root, ref);
      if (!f || files.has(f.path) || chars + f.text.length > TOTAL_CHARS) continue;
      files.set(f.path, f.text);
      chars += f.text.length;
    }
    if (opts.wide) {
      const terms = wordsOf(`${claim.name} ${claim.detail}`, 12);
      const found = (await searchCodeWide(root, units, terms)).map((h) => h.at);
      const path = (at: string) => at.replace(/:\d+$/, "");
      const fresh = found.filter((at) => !files.has(path(at)));
      // Two tests and two other files (services, queries, routes) not already read.
      const extra = [
        ...fresh.filter((at) => isTestPath(path(at))).slice(0, 2),
        ...fresh.filter((at) => !isTestPath(path(at))).slice(0, 2),
      ];
      for (const ref of extra) {
        const f = fileText(root, ref);
        if (!f || files.has(f.path) || chars + f.text.length > TOTAL_CHARS + WIDE_CHARS) continue;
        files.set(f.path, f.text);
        chars += f.text.length;
      }
    }
    const judge = () =>
      askJson(
        studio,
        projectId,
        "studio.verify",
        SYSTEM,
        [
          "Does this product already do the following? Judge from its code below.",
          "",
          `${claim.name}: ${claim.detail}`,
          ...(claim.goal
            ? [
                `The vision asks: ${claim.goal}`,
                "Judge it against what the vision asks of it: when any of that isn't there it is \"partial\" or \"missing\", even when the rest works. Something the vision doesn't ask for isn't missing; but a page, form or button that is there and fails when a person uses it isn't built, asked for or not.",
              ]
            : []),
          "",
          "A description that names a problem reports it: that is built only once the problem is gone.",
          "Follow it the whole way. Where one part calls another, compare each field sent with what the other side requires, keeps and answers: a request that would be refused, or a value dropped on the way, isn't working, however finished each side looks.",
          ...(opts.rules ?? []),
          "",
          '- "built": the code does it, from what the person sees to where it is stored or sent.',
          '- "partial": some of it works, but there is something people came to do that they can\'t; "line" says exactly what. A difference in content, wording, layout, or one shown detail is not that: answer "built" and mention it in "line".',
          '- "missing": the files that would do it are here and don\'t, or the list of all pages and endpoints has nothing for it.',
          '- "unsure": the files shown don\'t settle it. Use it whenever you would be guessing, and name in "need" up to 4 files, components or functions that would settle it.',
          '- "line": one plain sentence for the product owner, with no file names: what works, then what doesn\'t.',
          '- "code": up to 8 places that show it, "location" as path:line, "claim" one line.',
          "",
          'Answer as {"state", "line", "code": [{"location", "claim"}], "need": []}.',
          "",
          "## All pages and endpoints of the product",
          names(profiles, wordsOf(`${claim.name} ${claim.detail}`, 30)) || "None listed.",
          "",
          "## The files (line numbers before each |)",
          [...files].map(([p, t]) => `### ${p}\n${t}`).join("\n") || "No file looks close.",
        ].join("\n"),
        Judge,
        { onUsage: opts.onUsage, reuse: true },
      );
    let asked = await judge();
    // A second look with what the judge said it was missing, once.
    if (asked.ok && asked.data.state === "unsure" && asked.data.need.length > 0) {
      const had = files.size;
      for (const need of asked.data.need)
        for (const ref of [
          need,
          ...searchCode(root, units, wordsOf(need, 6))
            .slice(0, 2)
            .map((h) => h.at),
        ]) {
          const f = fileText(root, ref);
          if (f && !files.has(f.path) && files.size < had + 4) files.set(f.path, f.text);
        }
      if (files.size > had) asked = await judge();
    }
    if (!asked.ok) {
      opts.onVerdict(claim, null, asked.error);
      return;
    }
    // A place that isn't among the files read was made up: it is dropped.
    const code = asked.data.code.filter((c) => files.has(c.location.replace(/:\d.*$/, "")));
    opts.onVerdict(claim, { ...asked.data, code }, null);
  });
}
