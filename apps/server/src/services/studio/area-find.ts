import { createHash } from "node:crypto";
import type { StudioArea, StudioDoc, StudioFolder } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { covers } from "./folders";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";

/** Finding the areas: one agent call over the outline of both sides, checked against it. */

const Answer = z.object({
  areas: upTo(
    z.object({
      name: someText(120),
      summary: text(600).default(""),
      code: upTo(someText(1_000), 400).default([]),
      legacy: upTo(someText(1_000), 400).default([]),
      live: upTo(someText(200), 200).default([]),
    }),
    60,
  ),
  apps: upTo(
    z.object({
      app: someText(1_000),
      legacy: upTo(someText(1_000), 400).default([]),
    }),
    200,
  ).default([]),
});
export type AreaAnswer = z.infer<typeof Answer>;

const idOf = (kind: string, name: string) =>
  `${kind}-${createHash("sha1").update(name.trim().toLowerCase()).digest("hex").slice(0, 16)}`;

const NAMES = 160;

/** A folder on one line: its size and what its files define, cut short. */
function line(f: StudioFolder): string {
  const some = (label: string, items: { name: string }[]) =>
    items.length === 0
      ? ""
      : `${label} ${items
          .map((i) => i.name)
          .join(", ")
          .slice(0, NAMES)}${items.length > 1 ? ` (${items.length})` : ""}`;
  const holds = [some("pages", f.screens), some("endpoints", f.endpoints), some("data", f.entities)]
    .filter(Boolean)
    .join("; ");
  return `- ${f.path} (${f.lines.toLocaleString("en")} lines)${holds ? `: ${holds}` : ""}`;
}

/** The answer against the outline: only folders and items that exist, and none in two areas. */
export function areasFrom(
  answer: AreaAnswer,
  outline: { apps: string[]; code: StudioFolder[]; legacy: StudioFolder[] },
  doc: Pick<StudioDoc, "areas" | "currentApp">,
): StudioArea[] {
  const kept = doc.areas.filter((a) => a.edited);
  const taken = { code: new Set<string>(), legacy: new Set<string>() };
  for (const a of kept.filter((x) => x.kind === "area")) {
    for (const f of a.code) taken.code.add(f);
    for (const f of a.legacy) taken.legacy.add(f);
  }
  const exist = (side: "code" | "legacy", folders: string[], once: boolean) =>
    folders.flatMap((raw) => {
      const f = raw.replace(/\/$/, "");
      // A folder above the listed ones stands for all of them.
      const listed = outline[side].filter((x) => x.path === f || covers(f, `${x.path}/x`));
      return listed
        .map((x) => x.path)
        .filter((p) => {
          if (!once) return true;
          if (taken[side].has(p)) return false;
          taken[side].add(p);
          return true;
        });
    });
  const live = new Set((doc.currentApp?.items ?? []).map((i) => i.id));
  const has = (id: string) => kept.some((k) => k.id === id);
  const areas = answer.areas.flatMap((a): StudioArea[] => {
    const id = idOf("area", a.name);
    if (has(id)) return [];
    const code = exist("code", a.code, true);
    const legacy = exist("legacy", a.legacy, true);
    const items = a.live.filter((i) => live.delete(i));
    if (code.length + legacy.length + items.length === 0) return [];
    return [
      {
        id,
        kind: "area",
        name: a.name,
        summary: a.summary,
        code,
        legacy,
        live: items,
        edited: false,
      },
    ];
  });
  const matched = new Map(answer.apps.map((a) => [a.app.replace(/\/$/, ""), a.legacy]));
  const apps = outline.apps.flatMap((app): StudioArea[] => {
    const id = idOf("app", app);
    const mine = outline.code.filter((f) => f.path === app || covers(app, `${f.path}/x`));
    // Shared code with nothing of its own for people isn't an app to modernise.
    if (has(id) || !mine.some((f) => f.screens.length + f.endpoints.length > 0)) return [];
    const inApp = new Set(mine.map((f) => f.path));
    return [
      {
        id,
        kind: "app",
        name: app === "." ? "The whole app" : app,
        summary: "",
        code: [app],
        legacy: [...new Set(exist("legacy", matched.get(app) ?? [], false))],
        // What the live app does in the areas this app has a part in.
        live: areas.filter((a) => a.code.some((f) => inApp.has(f))).flatMap((a) => a.live),
        edited: false,
      },
    ];
  });
  return [...kept, ...areas, ...apps];
}

export async function findAreas(
  studio: StudioService,
  projectId: string,
  outline: { apps: string[]; code: StudioFolder[]; legacy: StudioFolder[] },
): Promise<{ ok: true; areas: StudioArea[] } | { ok: false; error: string }> {
  const doc = studio.doc(projectId);
  const items = (doc.currentApp?.items ?? []).filter((i) => !i.dropped);
  const names = doc.domains.map((d) => d.name);
  const prompt = [
    `Split this product into areas, so it can be ${outline.legacy.length > 0 || doc.start === "modernise" ? "modernised" : "improved"} one at a time.`,
    "",
    "An area is a part of the business people would recognise by name (such as Payments, or Member records) that could be finished and switched over as one piece. It holds several things people do, and its code usually runs across apps: the page, its admin screen and the endpoints behind them belong together. Aim for areas one team would take on, of roughly similar size.",
    "",
    'For each: "name" and "summary" in plain words for a product owner, "code" (folders of the new version), "legacy" (folders of the old one), "live" (ids from the live app\'s list). Copy folders exactly as listed. Put each folder and item in the one area it mostly serves; leave out shared code that serves them all.',
    outline.legacy.length > 0
      ? '"apps": for each app of the new version, the old folders that did its job.'
      : "",
    "",
    'Answer as {"areas": [{"name", "summary", "code": [], "legacy": [], "live": []}], "apps": [{"app", "legacy": []}]}.',
    "",
    names.length
      ? `## Areas already named on the map (keep these names)\n${names.join("\n")}\n`
      : "",
    `## Apps of the new version\n${outline.apps.join("\n")}`,
    "",
    "## Folders of the new version",
    ...outline.code.map(line),
    ...(outline.legacy.length
      ? ["", "## Folders of the old version", ...outline.legacy.map(line)]
      : []),
    ...(items.length
      ? ["", "## What people do in the live app", ...items.map((i) => `[${i.id}] ${i.name}`)]
      : []),
  ].join("\n");
  const asked = await askJson(
    studio,
    projectId,
    "studio.areas",
    "You know how large products are organised. Answer with one JSON object and nothing else.",
    prompt,
    Answer,
    { reuse: true },
  );
  if (!asked.ok) return asked;
  return { ok: true, areas: areasFrom(asked.data, outline, doc) };
}
