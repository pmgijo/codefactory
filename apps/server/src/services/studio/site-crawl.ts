import type { StudioSitePage } from "@codefactory/contracts";
import { publicFetch } from "../../public-fetch";
import { badRequest } from "../errors";
import { decodeEntities } from "../requirements/text";

/**
 * Reading the current app's public website: its pages, found from its sitemap and its own links,
 * with each page's title, headings and forms. It opens a bounded number of pages, a few at a
 * time, on the public internet only (`publicFetch`), stays on the site's own host, follows its
 * robots.txt, and never submits a form. Pages of one kind (news articles, a directory's entries)
 * are opened a few times and then only counted.
 */

const PAGES_MAX = 80;
/** Pages opened under one folder of the site (`/news/…`); the rest are counted. */
const PER_FOLDER = 3;
/** Pages in a row, linked from one page, with one title: the rest of that page's links are alike. */
const ALIKE = 3;
const LANES = 6;
const BYTES_MAX = 2_000_000;
const TIMEOUT_MS = 20_000;
const SKIP =
  /\.(?:jpe?g|png|gif|svg|webp|ico|css|js|mjs|json|xml|rss|pdf|docx?|xlsx?|pptx?|zip|mp[34]|woff2?|ttf)$|\/(?:wp-json|wp-admin|wp-content|feed|cdn-cgi|logout|signout)(?:\/|$)/i;

export interface SiteRead {
  pages: StudioSitePage[];
  /** Pages seen on the site in all. */
  found: number;
}

const clean = (s: string) =>
  decodeEntities(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

const attr = (tag: string, name: string) =>
  decodeEntities(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "");

/** A form in a line: its fields, then its button. Hidden and search-engine fields are left out. */
function formLine(html: string): string {
  const fields: string[] = [];
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const type = attr(m[0], "type").toLowerCase();
    if (["hidden", "submit", "button", "image", "reset"].includes(type)) continue;
    const name = attr(m[0], "placeholder") || attr(m[0], "aria-label") || attr(m[0], "name");
    fields.push(type === "password" ? "Password" : name || type || m[1] || "field");
  }
  const button =
    clean(/<button\b[^>]*>([\s\S]*?)<\/button>/i.exec(html)?.[1] ?? "") ||
    attr(/<input\b[^>]*type=["']submit["'][^>]*>/i.exec(html)?.[0] ?? "", "value");
  return fields.length ? `${fields.slice(0, 15).join(", ")}${button ? ` (${button})` : ""}` : "";
}

/** What one page's HTML says: its title, headings, forms and links. */
export function readPage(html: string, url: URL): { page: StudioSitePage; links: string[] } {
  const body = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
  const headings: string[] = [];
  for (const m of body.matchAll(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const t = clean(m[2] ?? "").slice(0, 200);
    if (t && !headings.includes(t)) headings.push(t);
  }
  const forms = [...body.matchAll(/<form\b[\s\S]*?<\/form>/gi)]
    .map((m) => formLine(m[0]).slice(0, 400))
    .filter((f, i, all) => f && all.indexOf(f) === i);
  const links = [...body.matchAll(/<a\b[^>]*>/gi)].flatMap((m) => {
    try {
      return [new URL(attr(m[0], "href"), url).href];
    } catch {
      return [];
    }
  });
  return {
    page: {
      url: url.href,
      title: clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").slice(0, 300),
      headings: headings.slice(0, 30),
      forms: forms.slice(0, 10),
      similar: 0,
    },
    links,
  };
}

/** The paths robots.txt asks every reader to leave alone. */
export function disallowed(robots: string): string[] {
  const out: string[] = [];
  let mine = false;
  let grouping = false;
  for (const raw of robots.split("\n")) {
    const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(raw);
    if (!m) continue;
    const k = m[1]?.toLowerCase();
    if (k === "user-agent") {
      mine = (grouping && mine) || m[2] === "*";
      grouping = true;
      continue;
    }
    grouping = false;
    if (mine && k === "disallow" && m[2]) out.push(m[2]);
  }
  return out;
}

const host = (u: URL) => u.host.replace(/^www\./, "");

/** A page's address without its query, hash and last slash, so one page is opened once. */
function pageKey(href: string, site: URL): string | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" || host(u) !== host(site) || SKIP.test(u.pathname)) return null;
    return `${site.origin}${u.pathname.replace(/\/+$/, "") || "/"}`;
  } catch {
    return null;
  }
}

const folderOf = (key: string) => {
  // A number stands for any entry: /17582/news-detail and /17581/news-detail are one kind.
  const parts = new URL(key).pathname.split("/").filter(Boolean);
  if (parts.length < 2) return "";
  return parts.some((p) => /^\d+$/.test(p))
    ? parts.map((p) => (/^\d+$/.test(p) ? "#" : p)).join("/")
    : parts.slice(0, -1).join("/");
};

async function get(
  url: string,
  doFetch: typeof fetch,
  site: URL,
): Promise<{ text: string; url: URL; type: string } | null> {
  let at = new URL(url);
  for (let hop = 0; hop < 5; hop++) {
    const res = await doFetch(at, {
      headers: {
        accept: "text/html,application/xml;q=0.8,text/plain;q=0.5",
        "user-agent": "CodeFactory",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return null;
      at = new URL(next, at);
      // A page that sends its visitors to another site is not this site's.
      if (at.protocol !== "https:" || host(at) !== host(site)) return null;
      continue;
    }
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!/html|xml|text\/plain/.test(type)) return null;
    const text = (await res.text()).slice(0, BYTES_MAX);
    return { text, url: at, type };
  }
  return null;
}

/** Read a website; `onStep` is told how far it got. Throws when its first page can't be read. */
export async function readSite(
  link: string,
  doFetch: typeof fetch = publicFetch,
  onStep: (line: string, opened: number, max: number) => void = () => {},
): Promise<SiteRead> {
  let site = new URL(link);
  let first: Awaited<ReturnType<typeof get>> = null;
  let why = "it didn't answer with a page";
  try {
    first = await get(site.href, doFetch, site);
  } catch (error) {
    why = error instanceof Error ? error.message : String(error);
  }
  if (!first || !/html/.test(first.type))
    throw badRequest(`Couldn't read ${site.host}: ${why}`, "studio_site_failed");
  site = first.url;
  const quiet = async (url: string) => {
    try {
      return (await get(url, doFetch, site))?.text ?? "";
    } catch {
      return "";
    }
  };
  const blocked = disallowed(await quiet(`${site.origin}/robots.txt`));
  const seen = new Set<string>();
  const queue: { key: string; from: string }[] = [];
  const add = (href: string, from: string) => {
    const key = pageKey(href, site);
    if (!key || seen.has(key)) return;
    const path = new URL(key).pathname;
    if (blocked.some((b) => path.startsWith(b.replace(/\*.*$/, "")) && b !== "/*?")) return;
    seen.add(key);
    queue.push({ key, from });
  };
  const pages = new Map<string, StudioSitePage>();
  // By the page that linked them: the latest titles, and the first page of a run that is alike.
  const runs = new Map<string, { title: string; first: string; n: number }>();
  const alike = (from: string) => (runs.get(from)?.n ?? 0) >= ALIKE;
  const take = (key: string, html: string, url: URL, from: string) => {
    const r = readPage(html, url);
    pages.set(key, { ...r.page, url: key });
    const run = runs.get(from);
    runs.set(
      from,
      run?.title === r.page.title
        ? { ...run, n: run.n + 1 }
        : { title: r.page.title, first: key, n: 1 },
    );
    for (const l of r.links) add(l, key);
  };
  const home = pageKey(site.href, site) ?? `${site.origin}/`;
  seen.add(home);
  take(home, first.text, site, "");
  // The sitemap comes after the home page's own links: what the site leads with matters most.
  const maps = [`${site.origin}/sitemap.xml`];
  for (let i = 0; i < maps.length && i < 12; i++) {
    for (const m of (await quiet(maps[i] ?? "")).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
      const loc = decodeEntities(m[1] ?? "");
      if (/\.xml$/i.test(loc)) maps.push(loc);
      else add(loc, "sitemap");
    }
  }
  const folders = new Map<string, { n: number; first: string }>();
  const more = new Map<string, number>();
  const count = (first: string) => more.set(first, (more.get(first) ?? 0) + 1);
  let next = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      while (next < queue.length && pages.size < PAGES_MAX) {
        const { key, from } = queue[next++] ?? { key: "", from: "" };
        const folder = folderOf(key);
        const was = folder ? folders.get(folder) : undefined;
        if (was && was.n >= PER_FOLDER) {
          count(was.first);
          continue;
        }
        if (from !== "sitemap" && alike(from)) {
          count(runs.get(from)?.first ?? key);
          continue;
        }
        if (folder) folders.set(folder, { n: (was?.n ?? 0) + 1, first: was?.first ?? key });
        try {
          const got = await get(key, doFetch, site);
          if (got && /html/.test(got.type) && !pages.has(key)) take(key, got.text, got.url, from);
        } catch {
          // A page that doesn't answer is left out; the rest are still read.
        }
        onStep(
          `Reading ${site.host}: ${pages.size} pages opened, ${seen.size} found`,
          pages.size,
          Math.min(PAGES_MAX, Math.max(pages.size, seen.size)),
        );
      }
    }),
  );
  return {
    found: seen.size,
    pages: [...pages.entries()].map(([key, p]) => ({ ...p, similar: more.get(key) ?? 0 })),
  };
}
