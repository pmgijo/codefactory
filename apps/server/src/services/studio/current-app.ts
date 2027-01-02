import { createHash, randomUUID } from "node:crypto";
import type {
  StudioChecklistItem,
  StudioCurrentApp,
  StudioDoc,
  StudioEvidence,
  StudioSitePage,
  StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { conflict, notFound } from "../errors";
import { fileOf } from "./area-scope";
import { askJson, eachLimited } from "./ask";
import { someText, text, upTo } from "./lenient";
import { readSite } from "./site-crawl";
import type { StudioService } from "./studio-service";
import { overlap } from "./value-gate";
import { verifyClaims } from "./verify";

/**
 * Modernising an old app known by its live website: read its pages (`site-crawl.ts`), list
 * what people do there, and check each against this repository's code (`verify.ts`) into a
 * checklist: working, partly there, missing, or unsure. Partly there and missing become findings
 * for the next synthesis; unsure never does. The person can leave an item out on purpose.
 */

const PAGE_BATCH = 25;
const ITEMS_MAX = 80;
const JOB = "current-app";

const SYSTEM = [
  "You list what people do on a website, for a team building its new version.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Items = z.object({
  items: upTo(
    z.object({
      name: someText(300),
      detail: text(1_000).default(""),
      url: text(2_000).default(""),
    }),
    60,
  ).default([]),
});

type Listed = z.infer<typeof Items>["items"][number];

const pageLines = (p: StudioSitePage) =>
  [
    `### ${p.url}${p.similar ? ` (and ${p.similar} more pages like it)` : ""}`,
    p.title ? `Title: ${p.title}` : "",
    p.headings.length ? `Headings: ${p.headings.slice(0, 14).join(" / ")}` : "",
    ...p.forms.map((f) => `Form: ${f}`),
  ]
    .filter(Boolean)
    .join("\n");

const itemId = (name: string) =>
  createHash("sha1").update(name.toLowerCase().trim()).digest("hex").slice(0, 12);

export class StudioCurrentAppWork {
  constructor(private readonly studio: StudioService) {}

  /** Read the website (again) in the background, then compare it once the code is mapped. */
  start(projectId: string, url: string): StudioView {
    if (this.studio.isRunning(projectId, JOB))
      throw conflict("The old app is already being read", "studio_site_running");
    this.studio.update(projectId, (d) => {
      const was = d.sources.find((s) => s.kind === "site");
      const sourceId = was?.id ?? randomUUID();
      const at = this.at();
      return {
        ...d,
        start: "modernise" as const,
        sources: was
          ? d.sources.map((s) => (s.id === was.id ? { ...s, url, path: "" } : s))
          : [
              ...d.sources,
              {
                id: sourceId,
                kind: "site" as const,
                title: `Old app (${new URL(url).host})`,
                use: "needs",
                useNote: "",
                path: "",
                text: "",
                readKind: null,
                origin: null,
                url,
                chars: 0,
                truncated: false,
                clauses: [],
                checkedAt: null,
                evidence: null,
                addedAt: at,
              },
            ],
        currentApp: {
          sourceId,
          url,
          status: "reading" as const,
          step: "Opening the site",
          progress: null,
          error: null,
          pages: [],
          found: 0,
          items: d.currentApp?.url === url ? d.currentApp.items : [],
          readAt: null,
          comparedAt: null,
        },
      };
    });
    this.studio.runInBackground(projectId, JOB, () =>
      this.guard(projectId, async () => {
        await this.read(projectId, url);
        if (this.mapped(projectId)) await this.compareAll(projectId);
      }),
    );
    return this.studio.view(projectId);
  }

  /** Compare the checklist with the code in the background; 409 until the code is mapped. */
  compare(projectId: string): StudioView {
    const app = this.studio.doc(projectId).currentApp;
    if (!app?.items.length) throw notFound("No old app has been read yet", "studio_no_site");
    if (!this.mapped(projectId))
      throw conflict("Map this app's code first", "studio_codebase_needed");
    if (this.studio.isRunning(projectId, JOB))
      throw conflict("The old app is already being compared", "studio_site_running");
    this.studio.runInBackground(projectId, JOB, () =>
      this.guard(projectId, () => this.compareAll(projectId)),
    );
    return this.studio.view(projectId);
  }

  /** Once the code is mapped, a site that was waiting for it is compared. */
  afterMapping(projectId: string): void {
    const app = this.studio.doc(projectId).currentApp;
    if (app?.items.length && !this.studio.isRunning(projectId, JOB)) this.compare(projectId);
  }

  /** Leave an item out of the new app, or bring it back. */
  drop(projectId: string, itemId: string, dropped: boolean): StudioView {
    const app = this.studio.doc(projectId).currentApp;
    if (!app?.items.some((i) => i.id === itemId))
      throw notFound(`No checklist item ${itemId}`, "studio_checklist_not_found");
    this.studio.update(projectId, (d) =>
      withFindings(
        d,
        (a) => ({
          ...a,
          items: a.items.map((i) => (i.id === itemId ? { ...i, dropped } : i)),
        }),
        this.at(),
      ),
    );
    return this.studio.view(projectId);
  }

  private mapped(projectId: string): boolean {
    const cb = this.studio.doc(projectId).codebase;
    return cb?.status === "done" && cb.scope === "whole";
  }

  private async guard(projectId: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      this.patch(projectId, {
        status: "failed",
        step: null,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 1_000),
      });
    }
  }

  private async read(projectId: string, url: string) {
    let told = 0;
    const site = await readSite(url, this.studio.deps.readers?.fetch, (step, done, total) => {
      // The record is an event log: progress is written now and then, not for each page.
      if (Date.now() - told < 4_000) return;
      told = Date.now();
      this.patch(projectId, { step, progress: { done, total } });
    });
    const groups: StudioSitePage[][] = [];
    for (let i = 0; i < site.pages.length; i += PAGE_BATCH)
      groups.push(site.pages.slice(i, i + PAGE_BATCH));
    this.patch(projectId, {
      pages: site.pages.slice(0, 200),
      found: site.found,
      step: `Listing what people do on its ${site.pages.length} pages`,
      progress: { done: 0, total: groups.length },
    });
    const found: Listed[][] = groups.map(() => []);
    let error = "";
    let listed = 0;
    await eachLimited(groups, 3, async (group, i) => {
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.site",
        SYSTEM,
        [
          "Below are pages of a website people use today. List what a person can do or find there, so its new version can be checked for each.",
          "",
          '- "name": the thing in 3 to 10 words, starting with a verb, such as "Search the church directory". "detail": one or two sentences on what it offers: the filters, the form\'s fields, what is listed. "url": the page it is on.',
          "- One item per kind of thing, not per page: many articles are one item, a directory's entries are one item, near-identical pages for many places are one item.",
          "- Each form, search, login and list counts. Leave out what every page has (address, menus, quick links, copyright) and single pieces of content.",
          "- Say what the page shows; don't guess what is behind a login beyond its name.",
          "",
          'Answer as {"items": [{"name", "detail", "url"}]}.',
          "",
          ...group.map(pageLines),
        ].join("\n"),
        Items,
      );
      if (asked.ok) found[i] = asked.data.items;
      else error = asked.error;
      this.patch(projectId, { progress: { done: ++listed, total: groups.length } });
    });
    const all = found.flat();
    const items = joinItems(
      groups.length > 1 ? await this.merge(projectId, all) : all,
      this.studio.doc(projectId).currentApp?.items ?? [],
    );
    if (items.length === 0) throw new Error(error || "Nothing could be listed from its pages");
    this.patch(projectId, { items, status: "read", step: null, progress: null, readAt: this.at() });
  }

  /** One list from the batches' lists: the same thing on many pages is one item. */
  private async merge(projectId: string, all: Listed[]): Promise<Listed[]> {
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.site.merge",
      SYSTEM,
      [
        "Below is what people do on a website, listed from its pages in batches, so the same thing appears more than once. Make it one list to check its new version against.",
        "",
        '- Join what one feature would do: reading news for four ministries is one item ("Read each ministry\'s news, events and albums"), a directory and its entries are one item, a list and its search are one item.',
        "- Keep apart what different people come for. What matters most to visitors first.",
        "- Describe what people can do, not the content that happens to be there today: no counts, names or titles of single entries.",
        '- Keep "url" from one of the joined items.',
        "",
        'Answer as {"items": [{"name", "detail", "url"}]}.',
        "",
        ...all.map((i) => `- ${i.name}: ${i.detail} (${i.url})`),
      ].join("\n"),
      Items,
    );
    return asked.ok && asked.data.items.length > 0 ? asked.data.items : all;
  }

  /**
   * Compare again what a change to the code may have settled or broken: items whose code changed,
   * and those not found working before. With `only`, an area's items, checked for the first time
   * too.
   */
  async recheck(projectId: string, changed: string[], only: string[] | null): Promise<void> {
    const items = this.studio.doc(projectId).currentApp?.items ?? [];
    const files = new Set(changed);
    const todo = items.filter(
      (i) =>
        !i.dropped &&
        (!only || only.includes(i.id)) &&
        (i.state === null ||
          (files.size > 0 && (i.state !== "working" || i.at.some((a) => files.has(fileOf(a)))))),
    );
    if (todo.length > 0 && !this.studio.isRunning(projectId, JOB))
      await this.compareAll(projectId, todo);
  }

  private async compareAll(projectId: string, some?: StudioChecklistItem[]) {
    const app = this.studio.doc(projectId).currentApp;
    if (!app) return;
    const todo = some ?? app.items.filter((i) => !i.dropped);
    this.patch(projectId, {
      status: "comparing",
      error: null,
      step: `Checking ${todo.length} things against the new app's code`,
      progress: { done: 0, total: todo.length },
    });
    const results = new Map<string, Partial<StudioChecklistItem>>();
    let told = Date.now();
    await verifyClaims(this.studio, projectId, todo, {
      onUsage: () => {},
      running: () => this.studio.doc(projectId).currentApp?.sourceId === app.sourceId,
      onVerdict: (claim, v, error) => {
        results.set(claim.id, {
          state: !v ? "unsure" : v.state === "built" ? "working" : v.state,
          note:
            v?.line ??
            (error
              ? "It couldn't be checked this time. Compare again, or look at it yourself."
              : ""),
          at: v?.code.map((c) => c.location).slice(0, 8) ?? [],
        });
        if (Date.now() - told < 4_000) return;
        told = Date.now();
        // Results show as they come in.
        this.patch(projectId, {
          items: apply(this.studio.doc(projectId).currentApp?.items ?? [], results),
          step: `Checked ${results.size} of ${todo.length} against the new app's code`,
          progress: { done: results.size, total: todo.length },
        });
      },
    });
    const at = this.at();
    this.studio.update(projectId, (d) =>
      withFindings(
        d,
        (a) => ({
          ...a,
          items: apply(a.items, results),
          status: "done",
          step: null,
          progress: null,
          comparedAt: at,
        }),
        at,
      ),
    );
  }

  private patch(projectId: string, fields: Partial<StudioCurrentApp>) {
    this.studio.update(projectId, (d) =>
      d.currentApp ? { ...d, currentApp: { ...d.currentApp, ...fields } } : d,
    );
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

const apply = (items: StudioChecklistItem[], results: Map<string, Partial<StudioChecklistItem>>) =>
  items.map((i) => ({ ...i, ...results.get(i.id) }));

/** The items without repeats; one the person dropped stays dropped when the site is read again. */
export function joinItems(found: Listed[], was: StudioChecklistItem[]): StudioChecklistItem[] {
  const dropped = new Set(was.filter((i) => i.dropped).map((i) => i.id));
  const out: StudioChecklistItem[] = [];
  for (const f of found) {
    if (out.some((o) => overlap(o.name, f.name) >= 0.7)) continue;
    const id = itemId(f.name);
    out.push({ ...f, id, state: null, note: "", at: [], dropped: dropped.has(id) });
  }
  return out.slice(0, ITEMS_MAX);
}

/** Change the checklist and write its findings again: what is missing or partly there, not dropped. */
function withFindings(
  doc: StudioDoc,
  change: (a: StudioCurrentApp) => StudioCurrentApp,
  at: string,
): StudioDoc {
  if (!doc.currentApp) return doc;
  const app = change(doc.currentApp);
  const tags = new Map(doc.evidence.map((e) => [e.id, e.capabilityId]));
  const findings = app.items.flatMap((i): StudioEvidence[] => {
    if (i.dropped || (i.state !== "missing" && i.state !== "partial")) return [];
    const id = `site:${i.id}`;
    return [
      {
        id,
        sourceId: app.sourceId,
        location: i.url.slice(0, 300),
        claim:
          `People can do this in the old app: ${i.name}. In the new app it ${i.state === "missing" ? "is missing" : "only partly works"}: ${i.note}`.slice(
            0,
            1_000,
          ),
        kind: "requirement",
        capabilityId: tags.get(id) ?? null,
        at,
      },
    ];
  });
  return {
    ...doc,
    currentApp: app,
    evidence: [...doc.evidence.filter((e) => e.sourceId !== app.sourceId), ...findings],
    sources: doc.sources.map((s) =>
      s.id === app.sourceId
        ? {
            ...s,
            evidence: { status: "done", hash: null, count: findings.length, error: null, at },
          }
        : s,
    ),
  };
}

/** Reading or comparing left by a server that stopped reads as failed, so it can start again. */
export function settleCurrentApp(doc: StudioDoc, running: boolean, why: string): StudioDoc {
  const app = doc.currentApp;
  if (running || (app?.status !== "reading" && app?.status !== "comparing")) return doc;
  return {
    ...doc,
    currentApp: { ...app, status: "failed", step: null, progress: null, error: why },
  };
}
