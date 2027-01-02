import { extname, join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import type { StudioCodeItem } from "@codefactory/contracts";
import { readText } from "./material";

/**
 * What a unit's code holds, listed by reading every file rather than asking an agent: its
 * screens, endpoints and stored data, each with path:line, and the internal links that lead to a
 * page that doesn't exist. Knows the common frameworks by their conventions; what it can't list,
 * the agent that reads the files adds (`codebase.ts`).
 */

export interface UnitInventory {
  screens: StudioCodeItem[];
  endpoints: StudioCodeItem[];
  entities: StudioCodeItem[];
  /** Links people see, and redirects, to a page of this unit that isn't there. */
  deadLinks: StudioCodeItem[];
  /** Lines in the files read. */
  lines: number;
}

const FILE_MAX = 200_000;
const UI_EXT = new Set([".tsx", ".jsx", ".vue", ".svelte", ".astro"]);
const TEST =
  /(^|\/)(__tests__|__mocks__|e2e|tests?|fixtures|test-results|playwright-report|storybook-static)\/|\.(test|spec|stories|e2e|d)\.[cm]?[jt]sx?$/i;

/** Tests, stories, type stubs and reports: not the product's own code. */
export const isTestFile = (path: string) => TEST.test(path);

/** Code of the product: a README that shows a line of code doesn't use it. */
const isCode = (path: string) =>
  !isTestFile(path) && !/\.(json|ya?ml|mdx?|txt|xml|properties|config)$/i.test(path);

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** A file-based route from the part of the path after its routes folder: groups are dropped. */
function routeOf(rest: string): string {
  const parts = rest.split("/").filter((p) => p && !/^\(.*\)$/.test(p) && !p.startsWith("@"));
  return `/${parts.join("/")}`;
}

/** The screen a file is by its framework's conventions (Next.js, SvelteKit, Nuxt), or null. */
export function fileScreen(path: string): string | null {
  const app = /(?:^|\/)app\/(?:(.*)\/)?page\.(?:tsx|jsx|ts|js|mdx)$/.exec(path);
  if (app) return routeOf(app[1] ?? "");
  const svelte = /(?:^|\/)routes\/(?:(.*)\/)?\+page\.svelte$/.exec(path);
  if (svelte) return routeOf(svelte[1] ?? "");
  const pages = /(?:^|\/)pages\/(.+)\.(?:tsx|jsx|vue|astro)$/.exec(path);
  if (pages && !/^(api\/|_app|_document|_error)/.test(pages[1] ?? ""))
    return routeOf((pages[1] ?? "").replace(/(^|\/)index$/, "$1"));
  if (/\.(jsp|aspx|cshtml)$/.test(path)) return `/${path.split("/").slice(-2).join("/")}`;
  return null;
}

const joinPath = (a: string, b: string) =>
  `/${[a, b]
    .join("/")
    .split("/")
    .filter((p) => p)
    .join("/")}`;

type Add = (list: "screens" | "endpoints" | "entities", name: string, index: number) => void;

function each(text: string, re: RegExp, f: (m: RegExpExecArray) => void) {
  for (const m of text.matchAll(re)) f(m as RegExpExecArray);
}

function readEndpoints(path: string, text: string, add: Add) {
  const route = /(?:^|\/)app\/(?:(.*)\/)?route\.(?:ts|js)$/.exec(path);
  if (route) {
    each(text, /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g, (m) => {
      add("endpoints", `${m[1]} ${routeOf(route[1] ?? "")}`, m.index);
    });
    return;
  }
  // Decorated controllers: a path on the class, a method and path on each handler.
  const controller =
    /@(?:Controller|RequestMapping|Route)\(\s*(?:\{[^}]*path:\s*)?(?:['"`]([^'"`]*)['"`])?/.exec(
      text,
    );
  if (controller) {
    each(text, /@(Get|Post|Put|Patch|Delete)(?:Mapping)?\(\s*(?:['"`]([^'"`]*)['"`])?/g, (m) => {
      add(
        "endpoints",
        `${m[1]?.toUpperCase()} ${joinPath(controller[1] ?? "", m[2] ?? "")}`,
        m.index,
      );
    });
    return;
  }
  each(text, /\[Http(Get|Post|Put|Patch|Delete)(?:\("([^"]*)"\))?\]/g, (m) =>
    add("endpoints", `${m[1]?.toUpperCase()} ${joinPath("", m[2] ?? "")}`, m.index),
  );
  if (/\.py$/.test(path)) {
    each(text, /@\w+\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/g, (m) =>
      add("endpoints", `${m[1] === "route" ? "ANY" : m[1]?.toUpperCase()} ${m[2]}`, m.index),
    );
  }
  if (/\b(express|hono|fastify|koa|router)\b/i.test(text) && !UI_EXT.has(extname(path))) {
    each(text, /\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]*)['"`]\s*,/g, (m) =>
      add("endpoints", `${m[1]?.toUpperCase()} ${m[2]}`, m.index),
    );
  }
}

function readEntities(path: string, text: string, add: Add) {
  if (path.endsWith(".prisma"))
    return each(text, /^model\s+(\w+)\s*\{/gm, (m) => add("entities", m[1] ?? "", m.index));
  each(
    text,
    /create\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?(?:\w+[`"\]]?\.[`"[]?)?(\w+)/gi,
    (m) => {
      if (path.endsWith(".sql")) add("entities", m[1] ?? "", m.index);
    },
  );
  each(text, /\b(?:pg|sqlite|mysql)Table\(\s*['"`](\w+)['"`]/g, (m) =>
    add("entities", m[1] ?? "", m.index),
  );
  each(text, /@Entity\b[^\n]*\n(?:\s*@[^\n]*\n)*\s*(?:export\s+|public\s+)?class\s+(\w+)/g, (m) =>
    add("entities", m[1] ?? "", m.index),
  );
  each(text, /^class\s+(\w+)\((?:models\.Model|Base|db\.Model)\)/gm, (m) =>
    add("entities", m[1] ?? "", m.index),
  );
}

/** Routes written in code (a router's `path`), for apps without file-based pages. */
function readCodeRoutes(text: string, add: Add) {
  each(text, /<Route\b[^>]*\bpath=\{?['"`]([^'"`]+)['"`]/g, (m) =>
    add("screens", joinPath("", m[1] ?? ""), m.index),
  );
  if (
    /createBrowserRouter|createRoute\b|createFileRoute|createRouter|RouterModule|useRoutes/.test(
      text,
    ) &&
    !/Hono|express/.test(text)
  ) {
    each(text, /createFileRoute\(\s*['"`]([^'"`]+)['"`]/g, (m) =>
      add("screens", m[1] ?? "", m.index),
    );
    each(text, /\bpath:\s*['"`]([^'"`]*)['"`]/g, (m) =>
      add("screens", joinPath("", m[1] ?? ""), m.index),
    );
  }
}

/** A place that leads a person to another page. */
interface Link {
  to: string;
  index: number;
  /** The page moves the person there itself, with nothing to click. */
  moves: boolean;
  /** The constant that lists the link, which shows it to no one until something uses it. */
  listedIn: string | null;
}

/** Internal links and redirects a file makes, as written. */
function linksOf(text: string): Link[] {
  const out: Link[] = [];
  each(
    text,
    /(\bhref=\{?|\bhref:\s*|\b(?:redirect|permanentRedirect|push|replace)\(\s*|\bto=\{?)['"`](\/[^'"`]*)['"`]/g,
    (m) =>
      out.push({
        to: m[2] ?? "",
        index: m.index,
        moves: /\($/.test((m[1] ?? "").trim()),
        listedIn: /:\s*$/.test(m[1] ?? "") ? constantAt(text, m.index) : null,
      }),
  );
  return out;
}

/** The top-level constant a place in a file is in, or null when it is in none. */
function constantAt(text: string, index: number): string | null {
  const starts = [
    ...text
      .slice(0, index)
      .matchAll(
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:(?:const|let|var)\s+([\w$]+)|function\b|class\b|[\w$({[])/gm,
      ),
  ];
  return starts.at(-1)?.[1] ?? null;
}

/** Whether anything in these texts uses a constant beyond declaring it. */
function isUsed(name: string, texts: Iterable<string>): boolean {
  const word = new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  let n = 0;
  for (const t of texts) {
    n += t.match(word)?.length ?? 0;
    if (n > 1) return true;
  }
  return false;
}

/** Where a framework sends people when there's nothing to show: its own "not found" and errors. */
const NOT_FOUND = /^\/(?:404|500|not-?found|_?error)\/?$/i;

/** Whether a link's path is one of the unit's routes, with `[id]`, `:id` or `$id` for any part. */
export function matchesRoute(to: string, routes: string[]): boolean {
  const path = to.split(/[?#]/)[0] ?? "";
  const want = path.split("/").filter(Boolean);
  return routes.some((r) => {
    const parts = r.split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] ?? "";
      if (/^\[+\.\.\.|^\*|^\$$/.test(p)) return want.length > i || p.startsWith("[[");
      if (want[i] === undefined) return false;
      if (/^(\[|:|\$|\{)/.test(p)) continue;
      if (p !== want[i]) return false;
    }
    return parts.length === want.length;
  });
}

/** Read a unit's files into its inventory. `files` are relative to `root`. */
export async function readInventoryOf(root: string, files: string[]): Promise<UnitInventory> {
  const lists = {
    screens: new Map<string, StudioCodeItem>(),
    endpoints: new Map<string, StudioCodeItem>(),
    entities: new Map<string, StudioCodeItem>(),
  };
  const links: (Link & { at: string })[] = [];
  const extra: string[] = [];
  let fileBased = 0;
  let lines = 0;
  let n = 0;
  for (const path of files) {
    // Thousands of files: let the server answer others in between.
    if (++n % 60 === 0) await breathe();
    if (!isCode(path)) continue;
    const text = readText(join(root, path), FILE_MAX);
    if (!text) continue;
    lines += text.split("\n").length;
    const add: Add = (list, name, index) => {
      const key = name.trim();
      if (key && !lists[list].has(key))
        lists[list].set(key, { name: key.slice(0, 300), at: `${path}:${lineAt(text, index)}` });
    };
    const screen = fileScreen(path);
    if (screen) {
      add("screens", screen, 0);
      fileBased++;
    }
    readEndpoints(path, text, add);
    readEntities(path, text, add);
    if (!screen) readCodeRoutes(text, add);
    for (const l of linksOf(text)) links.push({ ...l, at: `${path}:${lineAt(text, l.index)}` });
    // Redirects and rewrites a framework's configuration adds are routes too.
    if (/(^|\/)(next|nuxt)\.config\./.test(path))
      each(text, /\bsource:\s*['"`]([^'"`]+)['"`]/g, (m) => extra.push(m[1] ?? ""));
  }
  const routes = [
    ...[...lists.screens.keys()],
    ...[...lists.endpoints.keys()].map((e) => e.replace(/^\w+ /, "")),
    ...extra,
  ];
  // Only where pages are files is the list of pages complete enough to call a link dead.
  const deadLinks = new Map<string, StudioCodeItem>();
  const usedNames = new Map<string, boolean>();
  const used = (name: string) => {
    const known = usedNames.get(name);
    if (known !== undefined) return known;
    const code = files.filter(isCode).map((f) => readText(join(root, f), FILE_MAX));
    const now = isUsed(name, code);
    usedNames.set(name, now);
    return now;
  };
  if (fileBased >= 3)
    for (const l of links) {
      const to = l.to.split(/[?#]/)[0] ?? "";
      if (!to || to.includes("${") || /^\/(api|_next)\b|^\/\/|\.\w{2,5}$/.test(to)) continue;
      if (matchesRoute(to, routes) || deadLinks.has(to)) continue;
      if ((l.moves && NOT_FOUND.test(to)) || (l.listedIn && !used(l.listedIn))) continue;
      const name = l.moves
        ? `People are sent to ${to}, a page that doesn't exist`
        : `A link to ${to} leads to a page that doesn't exist`;
      deadLinks.set(to, { name, at: l.at });
    }
  const sorted = (m: Map<string, StudioCodeItem>, max: number) =>
    [...m.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, max);
  return {
    screens: sorted(lists.screens, 1_000),
    endpoints: sorted(lists.endpoints, 2_000),
    entities: sorted(lists.entities, 1_000),
    deadLinks: [...deadLinks.values()].slice(0, 60),
    lines,
  };
}
