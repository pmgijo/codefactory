import { extname, join } from "node:path";
import type { StudioDoc, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { filesUnder, inFolders } from "./folders";
import { isTestFile } from "./inventory";
import { text, upTo } from "./lenient";
import { codeLine, readText } from "./material";
import type { BrokenRequest } from "./requests";
import type { StudioService } from "./studio-service";

/**
 * Where a person at a screen gets nowhere: the screen calls an address the product's server
 * doesn't have, or says "coming soon". Reading every file finds these for certain and in full,
 * which an agent naming gaps doesn't; an agent then looks at each, since a fallback nobody
 * reaches is no gap, and says in plain words what the person can't do.
 */

/** A request to the product's own server, by its method (null when the code picks it) and path. */
export interface Call {
  /** What makes the request: the function called, and the base address put before the path. */
  via: string;
  method: string | null;
  route: string;
  file: string;
  line: number;
}

/** Something that looks like a dead end, still to be confirmed. */
export interface Suspect {
  file: string;
  line: number;
  /** What the code shows, for the agent that checks it. */
  says: string;
}

const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".vue", ".svelte", ".dart"]);
const UI = new Set([".tsx", ".jsx", ".vue", ".svelte", ".astro", ".html", ".dart"]);
const FILE_MAX = 200_000;
/** Dead ends of each kind looked at in one run, how many in one request, and lines shown. */
const MOST = 80;
const TOGETHER = 6;
const LANES = 6;
const AROUND = 45;
/** Something talks to this server when this many of its requests, and this share, reach it. */
const KNOWN_CALLS = 3;
const KNOWN_SHARE = 0.6;

const CALL = /([\w$][\w$.]*)\s*(?:<[^()]*?>)?\(\s*(['"`])/g;
/** Moving to a page or handling text, and a server declaring its own routes: no requests. */
const NOT_A_REQUEST =
  /(?:^|\.)(?:push|replace|redirect|permanentRedirect|navigate|prefetch|revalidatePath|includes|startsWith|endsWith|indexOf|split|join|test|match|log|warn|error|require|import|resolve)$|^(?:app|router|server|fastify|routes?)\./i;

/** The text of a string from its opening quote, with every value put in as `{}`. */
function stringAt(source: string, open: number): string | null {
  const quote = source[open];
  let out = "";
  for (let i = open + 1; i < source.length && out.length < 400; i++) {
    const c = source[i];
    if (c === quote) return out;
    if (c === "\\") i++;
    else if (c === "\n" && quote !== "`") return null;
    else if (c === "$" && source[i + 1] === "{" && quote === "`") {
      let depth = 0;
      for (i++; i < source.length; i++) {
        if (source[i] === "{") depth++;
        else if (source[i] === "}" && --depth === 0) break;
      }
      out += "{}";
    } else out += c;
  }
  return null;
}

/** A call's own text, up to its closing bracket. */
function callText(source: string, open: number): string {
  let depth = 0;
  const end = Math.min(source.length, open + 3_000);
  for (let i = open; i < end; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i);
  }
  return source.slice(open, end);
}

/** The requests a file makes, those without a body included. */
export function callsIn(file: string, source: string): Call[] {
  const out: Call[] = [];
  for (const m of source.matchAll(CALL)) {
    const name = m[1] ?? "";
    if (NOT_A_REQUEST.test(name)) continue;
    const start = m.index + m[0].length - 1;
    const raw = stringAt(source, start);
    if (!raw || !/^(?:\{\})?\/[\w{]/.test(raw)) continue;
    const base = raw.startsWith("{}")
      ? (/^\$\{([^}]*)\}/.exec(source.slice(start + 1, start + 120))?.[1] ?? "")
      : "";
    const route = raw
      .replace(/^\{\}/, "")
      .replace(/[?#].*$/, "")
      // A value right after a word is a query string: `/members${query}`.
      .replace(/([^/])\{\}.*$/, "$1")
      .replace(/\/$/, "");
    if (!route) continue;
    const own = callText(source, m.index + m[0].lastIndexOf("("));
    const verb = /\.(get|post|put|patch|delete)$/i.exec(name)?.[1];
    const option = /\bmethod:\s*(?:['"`](\w+)['"`])?/.exec(own);
    out.push({
      via: `${name.replace(/\.(?:get|post|put|patch|delete)$/i, "")} ${base.replace(/\W|_/g, "").toLowerCase()}`,
      method: verb ? verb.toUpperCase() : option ? (option[1]?.toUpperCase() ?? null) : "GET",
      route,
      file,
      line: source.slice(0, m.index).split("\n").length,
    });
  }
  return out;
}

const partsOf = (path: string) => {
  const parts = path.split("/").filter(Boolean);
  while (/^(?:api|rest|v\d+)$/i.test(parts[0] ?? "")) parts.shift();
  return parts;
};

/** Whether the server has the address: the same parts, where a value stands for any part. */
export function served(call: Call, endpoints: { name: string }[]): boolean {
  const want = partsOf(call.route);
  return endpoints.some((e) => {
    const [method = "", path = ""] = e.name.split(/\s+/);
    if (call.method && !/^(?:ANY|ALL)$/i.test(method) && method.toUpperCase() !== call.method)
      return false;
    const parts = partsOf(path);
    const rest = parts.findIndex((p) => /^(?:\*|\[+\.\.\.|\{\w+\+\}|:\w+\*)/.test(p));
    if (rest >= 0 ? want.length < rest : want.length !== parts.length) return false;
    return parts
      .slice(0, rest >= 0 ? rest : undefined)
      .every((p, i) => /^[[:${<*]/.test(p) || want[i] === "{}" || p === want[i]);
  });
}

/**
 * The calls to an address the server doesn't have. Only what is known to talk to this server
 * counts, by its other calls reaching it: a call to someone else's service is not a dead end.
 */
export function missingAddresses(calls: Call[], endpoints: { name: string }[]): Suspect[] {
  const byVia = new Map<string, { hit: number; all: number }>();
  const missed: Call[] = [];
  for (const c of calls) {
    const seen = byVia.get(c.via) ?? { hit: 0, all: 0 };
    seen.all++;
    if (served(c, endpoints)) seen.hit++;
    else missed.push(c);
    byVia.set(c.via, seen);
  }
  return missed.flatMap((c) => {
    const seen = byVia.get(c.via);
    if (!seen || seen.hit < KNOWN_CALLS || seen.hit / seen.all < KNOWN_SHARE) return [];
    const says = `calls ${c.method ?? "an address"} ${c.route}, which the server doesn't have`;
    return [{ file: c.file, line: c.line, says }];
  });
}

const SOON =
  /\b(?:coming soon|available soon|not (?:yet )?(?:available|implemented|supported) yet|not yet (?:available|implemented|supported)|under construction|no content available)\b/i;
const COMMENT = /^\s*(?:\/\/|\/?\*|\{\/\*|<!--|#)/;

/** Where a screen tells people a thing isn't there yet; comments don't count. */
export function placeholdersIn(file: string, source: string): Suspect[] {
  return source.split("\n").flatMap((l, i): Suspect[] => {
    const said = SOON.exec(l.replace(/\s\/\/ .*$/, ""))?.[0];
    if (!said || COMMENT.test(l)) return [];
    return [{ file, line: i + 1, says: `shows people "${said}"` }];
  });
}

const Answer = z.object({
  items: upTo(
    z.object({
      id: z.string(),
      result: z.enum(["blocked", "partly", "harmless"]).catch("harmless"),
      doing: text(120).default(""),
      line: text(600).default(""),
    }),
    TOGETHER,
  ).default([]),
});

const prompt = (suspects: [string, string][]) =>
  [
    "Each piece of code below is from a screen of this product, and looks like a dead end for the person using it. Look at each and say what it means for that person.",
    "",
    '- "blocked": the person can\'t do or see what the screen offers them there.',
    '- "partly": they can, but some of it fails, is missing or shows wrong.',
    '- "harmless": nobody is held up. It is a fallback tried after the real one worked, a page only developers open, a call to another company\'s service, or a message shown only when a list has nothing in it.',
    '- "doing": what the person is doing, as a short action that names the thing ("Take a news article off the site").',
    '- "line": one or two plain sentences for a product owner on what goes wrong for the person. No file names, addresses or code. Empty when harmless.',
    'Answer as {"items": [{"id", "result", "doing", "line"}]}, one for each.',
    ...suspects.map(([id, code]) => `\n## [${id}] ${code}`),
  ].join("\n");

/** Every dead end in the scope's screens, confirmed and in plain words. */
export async function deadEnds(
  studio: StudioService,
  projectId: string,
  doc: StudioDoc,
  onUsage: (u: StudioUsage) => void,
  /** The folders being looked at: only screens in them count. */
  folders: string[] | null = null,
): Promise<BrokenRequest[]> {
  const root = studio.deps.project(projectId).path;
  const endpoints = [
    ...doc.appProfiles.flatMap((p) => p.endpoints),
    ...(doc.outline?.code ?? []).flatMap((f) => f.endpoints),
  ].filter((e) => e.name.includes(" "));
  const calls: Call[] = [];
  const soon: Suspect[] = [];
  for (const f of filesUnder(root)) {
    if (isTestFile(f)) continue;
    const ext = extname(f);
    if (!CODE.has(ext) && !UI.has(ext)) continue;
    const source = readText(join(root, f), FILE_MAX);
    if (CODE.has(ext)) calls.push(...callsIn(f, source));
    if (UI.has(ext)) soon.push(...placeholdersIn(f, source));
  }
  const within = (s: Suspect) => !folders || inFolders(folders, s.file);
  const suspects = [
    ...missingAddresses(calls, endpoints).filter(within).slice(0, MOST),
    ...soon.filter(within).slice(0, MOST),
  ];
  const batches = Array.from({ length: Math.ceil(suspects.length / TOGETHER) }, (_, i) =>
    suspects.slice(i * TOGETHER, (i + 1) * TOGETHER),
  );
  const out: BrokenRequest[] = [];
  await eachLimited(batches, LANES, async (batch) => {
    const byId = new Map(batch.map((s, i) => [`D${i + 1}`, s]));
    const shown = [...byId].map(([id, s]): [string, string] => {
      const from = Math.max(0, s.line - 1 - AROUND);
      const code = readText(join(root, s.file), FILE_MAX)
        .split("\n")
        .slice(from, s.line + AROUND)
        .map((l, i) => `${from + i + 1}|${codeLine(l)}`)
        .join("\n");
      return [id, `${s.file}, line ${s.line}: ${s.says}\n${code}`];
    });
    const asked = await askJson(
      studio,
      projectId,
      "studio.dead-ends",
      "You are the codebase analyst on a product team. Answer with one JSON object and nothing else.",
      prompt(shown),
      Answer,
      { onUsage, reuse: true },
    );
    if (!asked.ok) return;
    for (const i of asked.data.items) {
      const s = byId.get(i.id);
      if (!s || i.result === "harmless" || !i.line) continue;
      out.push({
        name: i.doing || i.line.slice(0, 120),
        line: i.line,
        refused: i.result === "blocked",
        absent: true,
        at: `${s.file}:${s.line}`,
      });
    }
  });
  return out.sort((a, b) => Number(b.refused) - Number(a.refused) || a.at.localeCompare(b.at));
}
