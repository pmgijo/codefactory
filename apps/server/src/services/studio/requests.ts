import { basename, dirname, extname, join } from "node:path";
import type { StudioDoc, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { fileOf } from "./area-scope";
import { askJson, eachLimited } from "./ask";
import { filesUnder, inFolders } from "./folders";
import { someText, text, upTo } from "./lenient";
import { codeLine, readText } from "./material";
import type { StudioService } from "./studio-service";

/**
 * What the product's own screens send, against what its endpoints accept. Each side can look
 * finished while the form posts `message` and the server requires `body`, so nobody reading one
 * side names it as a gap. Every request with a body is paired with its endpoint here, and an agent
 * compares the two: a request that would be refused, or something a person typed that is lost.
 */

export interface Sender {
  method: string;
  /** The path as sent, with each value put in as `{}`. */
  route: string;
  file: string;
  line: number;
}

/** A request that doesn't do what the person at the screen expects. */
export interface BrokenRequest {
  /** What the person was doing. */
  name: string;
  line: string;
  /** Refused outright, rather than part of it lost. */
  refused: boolean;
  /** Nothing there does it at all (`dead-ends.ts`), rather than two halves that don't fit. */
  absent?: boolean;
  /** The sending line, as path:line. */
  at: string;
}

const SENDS = /method:\s*['"`](POST|PUT|PATCH)['"`]|\.(post|put|patch)\s*(?:<[^()]*>)?\(/i;
/** A server declaring a route, not a screen calling one. */
const DECLARES = /\b(?:app|router|server|fastify|route[rs]?)\.(?:post|put|patch)\s*\(/i;
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".vue", ".svelte", ".dart"]);
const TEST = /(?:\.(?:test|spec|stories)\.|__tests__|__mocks__|(?:^|\/)(?:tests?|e2e)\/)/;
const MOST = 400;
const LANES = 6;
/** Senders of one endpoint compared in one request. */
const TOGETHER = 3;
/** Lines shown around a request: the form's rules come before it, its inputs after. */
const BEFORE = 140;
const AFTER = 160;

const routeOf = (path: string) =>
  path
    .replace(/^\$\{[^}]*\}/, "")
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/[?#].*$/, "")
    .replace(/\$\{[^}]*\}|\{[^}]*\}|:\w+|\[[^\]]+\]/g, "{}")
    .replace(/\/$/, "");

/** The requests with a body a file sends. */
export function sendersIn(file: string, source: string): Sender[] {
  const lines = source.split("\n");
  return lines.flatMap((l, i): Sender[] => {
    const m = SENDS.exec(l);
    if (!m || DECLARES.test(l)) return [];
    // A publish or delete button sends nothing to compare.
    const near = lines.slice(i, i + 14).join("\n");
    if (m[1] && !/\bbody\b|\bdata\b/.test(near)) return [];
    // The path is on the call's own line; else above its options, or below as its first argument.
    const others = m[1] ? [1, 2, 3, 4, 5, 6].map((n) => i - n) : [i + 1, i + 2];
    for (const k of [i, ...others]) {
      const path = /['"`]((?:\$\{[^}]*\}|https?:\/)?\/[^'"`\s]*)['"`]/.exec(lines[k] ?? "")?.[1];
      if (path)
        return [
          { method: (m[1] ?? m[2] ?? "").toUpperCase(), route: routeOf(path), file, line: i + 1 },
        ];
    }
    return [];
  });
}

/** The endpoint a request reaches: the same path, or the same but for a prefix such as /api/v1. */
export function endpointOf(
  sender: Sender,
  endpoints: { name: string; at: string }[],
): { name: string; at: string } | null {
  const found = endpoints.filter((e) => {
    const [method = "", path = ""] = e.name.split(/\s+/);
    if (method.toUpperCase() !== sender.method || !e.at) return false;
    const route = routeOf(path);
    if (route === "" || sender.route === "") return false;
    return route === sender.route || route.endsWith(sender.route) || sender.route.endsWith(route);
  });
  return found.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

const numbered = (lines: string[], from: number, to: number) =>
  lines
    .slice(Math.max(0, from), to)
    .map((l, i) => `${Math.max(0, from) + i + 1}|${codeLine(l)}`)
    .join("\n");

const plain = (s: string) => s.replace(/[^a-z0-9]/gi, "").toLowerCase();

/** The endpoint's code with the shapes it accepts and the code it hands them to. */
function receiverOf(root: string, files: string[], at: string): string {
  const file = fileOf(at);
  const line = Number(/:(\d+)/.exec(at)?.[1] ?? 1);
  const linesOf = (f: string) => readText(join(root, f), 200_000).split("\n");
  const own = linesOf(file);
  const handler = own.slice(line - 1, line + 24).join("\n");
  const out = [`### ${file}\n${numbered(own, line - 12, line + 24)}`];
  const byName = new Map(files.map((f) => [plain(basename(f, extname(f))), f]));
  const near = dirname(file);
  const seen = new Set([file]);
  // What it calls next, by the type its class was given, and the method called there.
  const calls = [...handler.matchAll(/this\.(\w+)\.(\w+)\(/g)].slice(0, 2);
  for (const [, field, method] of calls) {
    const type = new RegExp(`\\b${field}\\s*:\\s*([A-Z]\\w+)`).exec(own.join("\n"))?.[1];
    const f = type && byName.get(plain(type));
    if (!f || seen.has(f)) continue;
    seen.add(f);
    const lines = linesOf(f);
    const n = lines.findIndex((l) =>
      new RegExp(`^\\s*(?:async\\s+|public\\s+)*${method}\\s*\\(`).test(l),
    );
    if (n >= 0) out.push(`### ${f}\n${numbered(lines, n, n + 90)}`);
  }
  // The shapes: named in the handler, then named in those (a partial of another, an enum).
  let names = [
    ...new Set(handler.match(/\b[A-Za-z]\w*(?:Dto|DTO|Schema|Input|Body|Payload|Request)\b/g)),
  ];
  for (let depth = 0; depth < 2; depth++) {
    const next: string[] = [];
    for (const name of names) {
      const f =
        byName.get(plain(name)) ??
        files.find(
          (x) =>
            x.startsWith(`${near}/`) &&
            new RegExp(`\\b(?:class|interface|type|const|enum)\\s+${name}\\b`).test(
              readText(join(root, x), 60_000),
            ),
        );
      if (!f || seen.has(f) || seen.size > 7) continue;
      seen.add(f);
      const lines = linesOf(f);
      out.push(`### ${f}\n${numbered(lines, 0, 110)}`);
      next.push(
        ...(lines.join("\n").match(/\b[A-Z]\w*(?:Dto|DTO|Enum|Action|Status|Type)\b/g) ?? []),
      );
    }
    names = [...new Set(next)].slice(0, 6);
  }
  return out.join("\n");
}

const Answer = z.object({
  items: upTo(
    z.object({
      id: z.string(),
      result: z.enum(["works", "refused", "lost", "unsure"]).catch("unsure"),
      doing: text(120).default(""),
      line: text(600).default(""),
      proof: upTo(someText(300), 4).default([]),
    }),
    TOGETHER,
  ).default([]),
});

const prompt = (endpoint: string, receiver: string, senders: [string, string][]) =>
  [
    `Screens of this product send a request to its own endpoint "${endpoint}". Compare what each one sends with what the endpoint does with it.`,
    "",
    '- "refused": the request a person makes by filling in the screen would be turned down, or fail: a field the endpoint requires is never sent or has another name, or a value, type or length it doesn\'t accept is.',
    '- "lost": it is accepted, but something the person typed or picked is dropped or turned into something else and never saved, sent or used.',
    '- "works": neither. A field the endpoint takes that the screen doesn\'t offer is no fault.',
    '- "unsure": the code shown doesn\'t settle it.',
    '- "doing": what the person is doing, as a short action ("Send a message from the contact page").',
    '- "line": one or two plain sentences for a product owner on what goes wrong for the person, naming the fields. Empty when it works.',
    '- "proof": the lines that show it, as path:line.',
    'Answer as {"items": [{"id", "result", "doing", "line", "proof"}]}, one for each screen.',
    "",
    "## The endpoint",
    receiver,
    "",
    ...senders.map(([id, code]) => `## [${id}] The screen\n${code}`),
  ].join("\n");

/** Compare every request the scope's code sends with its endpoint; those that don't hold up. */
export async function brokenRequests(
  studio: StudioService,
  projectId: string,
  doc: StudioDoc,
  onUsage: (u: StudioUsage) => void,
  /** The folders being looked at: a request counts when its screen or its endpoint is in them. */
  folders: string[] | null = null,
): Promise<BrokenRequest[]> {
  const root = studio.deps.project(projectId).path;
  const endpoints = [
    ...doc.appProfiles.flatMap((p) => p.endpoints),
    ...(doc.outline?.code ?? []).flatMap((f) => f.endpoints),
  ].filter((e) => e.name.includes(" "));
  if (endpoints.length === 0) return [];
  const files = filesUnder(root).filter((f) => !TEST.test(f));
  const within = (f: string) => !folders || inFolders(folders, f);
  const groups = new Map<string, { name: string; at: string; senders: Sender[] }>();
  let count = 0;
  for (const f of files) {
    if (count >= MOST || !CODE.has(extname(f))) continue;
    for (const s of sendersIn(f, readText(join(root, f), 200_000))) {
      const e = endpointOf(s, endpoints);
      if (!e || fileOf(e.at) === f || !(within(f) || within(fileOf(e.at)))) continue;
      count++;
      const g = groups.get(e.at) ?? { ...e, senders: [] };
      g.senders.push(s);
      groups.set(e.at, g);
    }
  }
  const asks = [...groups.values()].flatMap((g) =>
    Array.from({ length: Math.ceil(g.senders.length / TOGETHER) }, (_, i) => ({
      ...g,
      senders: g.senders.slice(i * TOGETHER, (i + 1) * TOGETHER),
    })),
  );
  const out: BrokenRequest[] = [];
  await eachLimited(asks, LANES, async (g) => {
    let receiver: string;
    try {
      receiver = receiverOf(root, files, g.at);
    } catch {
      return; // The endpoint moved since it was read.
    }
    const byId = new Map(g.senders.map((s, i) => [`S${i + 1}`, s]));
    const code = [...byId].map(([id, s]): [string, string] => {
      const lines = readText(join(root, s.file), 200_000).split("\n");
      return [id, `### ${s.file}\n${numbered(lines, s.line - BEFORE, s.line + AFTER)}`];
    });
    const asked = await askJson(
      studio,
      projectId,
      "studio.requests",
      "You are the codebase analyst on a product team. Answer with one JSON object and nothing else.",
      prompt(g.name, receiver, code),
      Answer,
      { onUsage, reuse: true },
    );
    if (!asked.ok) return;
    for (const i of asked.data.items) {
      const s = byId.get(i.id);
      if (!s || (i.result !== "refused" && i.result !== "lost") || !i.line) continue;
      out.push({
        name: i.doing || g.name,
        line: i.line,
        refused: i.result === "refused",
        at: `${s.file}:${s.line}`,
      });
    }
  });
  return out.sort((a, b) => Number(b.refused) - Number(a.refused) || a.at.localeCompare(b.at));
}
