import type {
  StudioChange,
  StudioDoc,
  StudioLegacyModule,
  StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { someText, text, upTo } from "./lenient";
import {
  callFixes,
  type Point,
  parityPoints,
  plainTitle,
  type Work,
  workChange,
} from "./parity-changes";
import type { StudioService } from "./studio-service";
import { WORTH_IT } from "./value-gate";
import { verifyClaims } from "./verify";

/**
 * From points to work: the comparison lists every difference, often several with one cause, so
 * one call joins them into the pieces of work a person would decide on, each titled as an action
 * and judged for value. Every point ends up in one piece, in other work, or listed as left out.
 */

/** Points one call groups. */
const BATCH = 80;

const Answer = z.object({
  work: upTo(
    z.object({
      title: someText(120),
      points: z.array(z.string()).min(1),
      value: text(600).default(""),
      score: z.number().catch(3).default(3),
    }),
    BATCH,
  ).default([]),
  rest: upTo(
    z.object({
      point: z.string(),
      by: text(300).nullable().default(null).catch(null),
      why: text(300).default(""),
    }),
    BATCH,
  ).default([]),
});
export type WorkAnswer = z.infer<typeof Answer>;

type Out = { changes: StudioChange[]; leftOut: { title: string; why: string }[] };

export async function parityWork(
  studio: StudioService,
  projectId: string,
  runId: string,
  doc: StudioDoc,
  inventory: StudioLegacyModule[],
  opts: {
    base: (op: StudioChange["op"], domain: string, title: string) => StudioChange;
    /** Where work for something with no capability here yet goes. */
    newArea: string;
    /** Work this run proposes already. */
    others: StudioChange[];
    onUsage: (u: StudioUsage) => void;
  },
): Promise<Out> {
  const calls = callFixes(doc, opts.base);
  const all = parityPoints(doc, inventory, opts.newArea);
  const { points, leftOut } = await really(studio, projectId, all, opts.onUsage);
  const groups: Point[][] = [];
  for (let i = 0; i < points.length; i += BATCH) groups.push(points.slice(i, i + BATCH));
  const works: Work[][] = groups.map(() => []);
  const titles = [...calls, ...opts.others].map((c) => c.story?.title ?? c.epic?.title ?? c.title);
  await eachLimited(groups, 3, async (group, n) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.parity.work",
      "You plan the work that brings a new version of a product up to what its live version does. Answer with one JSON object and nothing else.",
      brief(group, titles),
      Answer,
      { onUsage: opts.onUsage },
    );
    const got = settleWork(group, asked.ok ? asked.data : null, titles);
    works[n] = got.work;
    leftOut.push(...got.leftOut);
  });
  return {
    changes: [...calls, ...works.flat().flatMap((w) => workChange(runId, opts.base, w))],
    leftOut,
  };
}

/** Points without the features the new version turns out to have, though nothing matched them. */
async function really(
  studio: StudioService,
  projectId: string,
  points: Point[],
  onUsage: (u: StudioUsage) => void,
): Promise<{ points: Point[]; leftOut: Out["leftOut"] }> {
  const leftOut: Out["leftOut"] = [];
  const claims = points.flatMap((p) =>
    p.feature ? [{ id: p.id, name: p.about, detail: p.feature.summary || p.feature.name }] : [],
  );
  if (claims.length === 0) return { points, leftOut };
  const drop = new Set<string>();
  await verifyClaims(studio, projectId, claims, {
    onUsage,
    onVerdict: (claim, v) => {
      if (v?.state !== "built") return;
      drop.add(claim.id);
      leftOut.push({ title: claim.name, why: "The new version already does this" });
    },
  });
  return { points: points.filter((p) => !drop.has(p.id)), leftOut };
}

function brief(points: Point[], titles: string[]): string {
  return [
    "Below is what a product's live version does that its new version does differently, or not at all. People switch over once the new version does everything that matters here. Turn it into the pieces of work a product owner would say yes or no to.",
    "",
    'Points with one cause, or that one fix settles, are one piece. Points that need separate decisions stay apart. Every point is in exactly one piece, or in "rest".',
    "",
    '- "title": the work as a short action in plain words, under 70 characters, such as "Ask for a full valuation above $2,000,000": no file names or jargon.',
    '- "value": one plain sentence on what goes wrong for people today, or what they gain.',
    '- "score": 5 when something people rely on is broken, impossible or gives a wrong result, 4 for a clear loss many would notice, 3 for a smaller one, 1 or 2 when hardly anyone would care.',
    '- "rest": points that need no work of their own: "by" is the title of the work listed below that settles it, copied as listed; or "by" null and "why" in a few words when it makes no difference to people. A business rule that gives another result always makes a difference.',
    "",
    'Answer as {"work": [{"title", "points": ["P1"], "value", "score"}], "rest": [{"point": "P2", "by", "why"}]}.',
    "",
    "## Work already listed",
    ...(titles.length ? titles.map((t) => `- ${t}`) : ["None."]),
    "",
    "## Points",
    ...points.map((p, i) =>
      [
        `[P${i + 1}] ${p.area} › ${p.about}: ${p.item ? p.item.subject : "a whole feature the new version lacks"}`,
        p.item
          ? `Live: ${p.item.legacySays || "(not said)"} New: ${p.item.currentSays || "doesn't do it."}${p.item.confidence === "low" ? " (not certain)" : ""}`
          : `Live: ${p.feature?.summary} ${p.feature?.rules.map((r) => r.statement).join(" ")}`,
      ].join("\n"),
    ),
  ].join("\n");
}

/** The answer as work. A point it skips, or says unlisted work settles, is work of its own. */
export function settleWork(
  points: Point[],
  answer: WorkAnswer | null,
  titles: string[],
): { work: Work[]; leftOut: { title: string; why: string }[] } {
  const byId = new Map(points.map((p, i) => [`P${i + 1}`, p]));
  const listed = new Set(titles.map((t) => t.toLowerCase().trim()));
  const taken = new Set<Point>();
  const take = (ref: string): Point[] => {
    const p = byId.get(ref.replace(/[[\]\s]/g, ""));
    if (!p || taken.has(p)) return [];
    taken.add(p);
    return [p];
  };
  const work: Work[] = [];
  const leftOut: { title: string; why: string }[] = [];
  for (const w of answer?.work ?? []) {
    const mine = w.points.flatMap(take);
    if (mine.length === 0) continue;
    const score = Math.min(5, Math.max(1, Math.round(w.score)));
    if (score < WORTH_IT) leftOut.push({ title: w.title, why: "Low value" });
    else
      work.push({
        title: w.title,
        points: mine,
        ...(w.value ? { value: { line: w.value, score } } : {}),
      });
  }
  for (const r of answer?.rest ?? []) {
    if (r.by ? !listed.has(r.by.toLowerCase().trim()) : !r.why) continue;
    for (const p of take(r.point))
      if (!r.by) leftOut.push({ title: p.item?.subject ?? p.about, why: r.why });
  }
  for (const p of points) if (!taken.has(p)) work.push({ title: plainTitle(p), points: [p] });
  return { work, leftOut };
}
