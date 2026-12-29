import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { snippetOf } from "../src/services/studio/code-confirm";
import { joinItems } from "../src/services/studio/current-app";
import { readInventoryOf } from "../src/services/studio/inventory";
import { looksLikeSite } from "../src/services/studio/scans";
import { readSite } from "../src/services/studio/site-crawl";
import { removeTree } from "./support/remove-tree";

/** Reading a current app's website, and the lists read straight from this app's files. */

const page = (title: string, body: string) =>
  `<html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;

function site(pages: Record<string, string>) {
  const asked: string[] = [];
  const fetcher = (async (url: string | URL | Request) => {
    const u = new URL(String(url));
    asked.push(u.pathname);
    const body = pages[u.pathname];
    return body === undefined
      ? new Response("", { status: 404 })
      : new Response(body, {
          headers: { "content-type": u.pathname.endsWith(".txt") ? "text/plain" : "text/html" },
        });
  }) as typeof fetch;
  return { fetcher, asked };
}

describe("reading a current app's website", () => {
  it("keeps to the site and robots.txt, reads forms, and opens only a few pages of one kind", async () => {
    const news = Array.from({ length: 12 }, (_, i) => `/${100 + i}/news-detail`);
    const pages: Record<string, string> = {
      "/robots.txt": "User-agent: *\nDisallow: /private",
      "/": page(
        "Home",
        `<a href="/contact">Contact</a><a href="/private/x">x</a><a href="https://other.example/">o</a>${news
          .map((n) => `<a href="${n}">n</a>`)
          .join("")}`,
      ),
      "/contact": page(
        "Contact us",
        '<form><input name="email" placeholder="Email"><button>Send</button></form>',
      ),
      ...Object.fromEntries(news.map((n) => [n, page(`Story ${n}`, "")])),
    };
    const { fetcher, asked } = site(pages);
    const got = await readSite("https://93.184.216.34/", fetcher, () => {});
    expect(got.pages.find((p) => p.title === "Contact us")?.forms.join()).toMatch(/Email/);
    expect(asked).not.toContain("/private/x");
    const opened = got.pages.filter((p) => p.url.includes("news-detail"));
    expect(opened.length).toBeLessThan(6);
    expect(opened.length + opened.reduce((n, p) => n + p.similar, 0)).toBe(12);
  });

  it("tells a website from a repository", () => {
    expect(looksLikeSite("https://www.example.org/")).toBe(true);
    expect(looksLikeSite("https://github.com/org/app")).toBe(false);
    expect(looksLikeSite("https://code.example.org/app.git")).toBe(false);
    expect(looksLikeSite("../old-app")).toBe(false);
  });

  it("lists each thing once and keeps what the person left out", () => {
    const one = { name: "Search the church directory", detail: "", url: "" };
    const first = joinItems([one, { ...one, name: "Search church directory" }], []);
    expect(first).toHaveLength(1);
    const again = joinItems(
      [one],
      first.map((i) => ({ ...i, dropped: true })),
    );
    expect(again[0]?.dropped).toBe(true);
  });
});

describe("what this app's files hold", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "codefactory-inventory-"));
    const write = (file: string, text: string) => {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    write("app/(site)/news/[id]/page.tsx", "export default function P() { return null }");
    write("app/about/page.tsx", "export default function P() { return null }");
    write("app/page.tsx", '<><a href="/news/4">ok</a>\n<a href="/donate">gone</a></>');
  });
  afterAll(() => removeTree(root));

  it("finds the screens and the links that lead nowhere", async () => {
    const got = await readInventoryOf(root, [
      "app/(site)/news/[id]/page.tsx",
      "app/about/page.tsx",
      "app/page.tsx",
    ]);
    expect(got.screens).toHaveLength(3);
    expect(got.deadLinks.map((d) => d.name).join()).toMatch(/\/donate/);
    expect(got.deadLinks.map((d) => d.name).join()).not.toMatch(/\/news/);
  });

  it("counts only links a page shows, and no redirect to the not-found page", async () => {
    const write = (file: string, text: string) => {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    write(
      "lib/links.ts",
      [
        'export const unusedLinks = [\n  { href: "/library" },\n];',
        'export const menu = [\n  { href: "/events" },\n];',
      ].join("\n\n"),
    );
    write("README.md", "Import `unusedLinks` from lib/links.");
    write("app/about/page.tsx", 'import { menu } from "@/lib/links";\nexport default () => menu;');
    write(
      "app/(site)/news/[id]/page.tsx",
      'export default function P() {\n  if (!x) redirect("/404");\n  redirect("/dashboard");\n}',
    );
    const got = await readInventoryOf(root, [
      "app/(site)/news/[id]/page.tsx",
      "app/about/page.tsx",
      "app/page.tsx",
      "lib/links.ts",
      "README.md",
    ]);
    expect(got.deadLinks.map((d) => d.name).sort()).toEqual([
      "A link to /donate leads to a page that doesn't exist",
      "A link to /events leads to a page that doesn't exist",
      "People are sent to /dashboard, a page that doesn't exist",
    ]);
  });

  it("shows the lines a claim points at, and never a file outside", () => {
    expect(snippetOf(root, "app/page.tsx:2")).toContain('2|<a href="/donate">');
    expect(snippetOf(root, "../../etc/hosts:1")).toBe("");
    expect(snippetOf(root, "app/nope.tsx:1")).toBe("");
  });
});
