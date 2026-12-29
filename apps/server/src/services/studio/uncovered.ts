import { randomUUID } from "node:crypto";
import {
  StudioCapability,
  type StudioChange,
  type StudioDoc,
  type StudioDomain,
  type StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { wordsOf } from "./code-index";
import { gapWork } from "./facts";
import { WORDED } from "./gap-titles";
import { someText, text, upTo } from "./lenient";
import { looseEnds } from "./loose-ends";
import type { BrokenRequest } from "./requests";
import type { StudioService } from "./studio-service";
import { overlap } from "./value-gate";

/**
 * The coverage check of a whole gap analysis. The panel names the gaps most worth closing, and
 * one piece of work often closes several, so a gap the code or the old app shows could end up in
 * nobody's work without a word. One call matches every known gap to the work proposed, planned or
 * turned down; what is left becomes work of its own, which the value gate then judges like any
 * other.
 */

/** A known gap: a capability not fully built, or something the old app does that this one lacks. */
export interface KnownGap {
  id: string;
  area: string;
  cap: StudioCapability;
  /** Read from the old app, so its area is still to choose. */
  live: boolean;
}

/** Pieces of work one coverage check may add. */
const MOST = 60;
/** How alike two titles are to be the same work. */
const SAME = 0.6;

const Answer = z.object({
  work: upTo(
    z.object({
      title: someText(120),
      gaps: z.array(z.string()).min(1),
      line: text(600).default(""),
      area: text(200).default(""),
      criteria: upTo(someText(300), 5).default([]),
    }),
    MOST,
  ).default([]),
  /** Every other gap: the listed work that closes it, or why it isn't worth work. */
  rest: upTo(
    z.object({
      gap: z.string(),
      by: text(300).nullable().default(null).catch(null),
      why: text(300).default(""),
    }),
    300,
  ).default([]),
});
export type UncoveredAnswer = z.infer<typeof Answer>;

/**
 * Every gap worth work: the map's of medium impact and up or that hold back a goal, then the old app's. A new app with no
 * code yet has nothing to check the old app's list against, so all of it is still to build.
 */
export function knownGaps(
  doc: StudioDoc,
  proposed: StudioDomain[],
  broken: BrokenRequest[] = [],
): KnownGap[] {
  const map = proposed.flatMap((d) =>
    d.capabilities
      .filter((c) => c.state !== "built" && c.gap && (c.gap.impact !== "low" || c.gap.goalId))
      .map((cap) => ({ area: d.name, cap, live: false })),
  );
  const live = (doc.start === "modernise" ? (doc.currentApp?.items ?? []) : [])
    .map((i) => (i.state === null && !doc.codebase ? { ...i, state: "missing" as const } : i))
    .filter((i) => !i.dropped && (i.state === "missing" || i.state === "partial"))
    .map((i) => ({
      area: "",
      live: true,
      cap: StudioCapability.parse({
        id: `live-${i.id}`.slice(0, 200),
        name: i.name,
        summary: i.detail,
        state: i.state,
        gap: {
          impact: i.state === "missing" ? "high" : "medium",
          line: i.note || i.detail || i.name,
        },
      }),
    }));
  // Two halves of the product that don't fit together, which neither half shows.
  const requests = broken.map((b) => ({
    area: "",
    live: false,
    cap: StudioCapability.parse({
      id: `request-${b.at}`.slice(0, 200),
      name: b.name,
      summary: b.line,
      state: b.absent ? "missing" : "partial",
      gap: { impact: b.refused ? "high" : "medium", line: b.line },
    }),
  }));
  return [...requests, ...map, ...live].map((g, n) => ({ ...g, id: `G${n + 1}` }));
}

/** The titles of work that may already close a gap: proposed now, on the map, or turned down. */
function workLines(doc: StudioDoc, changes: StudioChange[]): string[] {
  const line = (epic: { title: string; stories: { title: string }[] }, where: string) =>
    `- ${where}: ${epic.title}${epic.stories.length ? ` (${epic.stories.map((s) => s.title).join("; ")})` : ""}`;
  const of = (c: StudioChange, how: string) =>
    c.epic
      ? [line(c.epic, `${how}, ${c.capability?.name || c.domain}`)]
      : c.story
        ? [`- ${how}: ${c.story.title}`]
        : [];
  return [
    ...changes.flatMap((c) => of(c, "Proposed")),
    ...doc.domains.flatMap((d) =>
      d.capabilities.flatMap((c) => c.epics.map((e) => line(e, `Planned, ${c.name}`))),
    ),
    ...doc.changes.filter((c) => c.status === "rejected").flatMap((c) => of(c, "Turned down")),
  ];
}

/** The answer as changes: one epic a piece of work, under the first of its gaps that is on the map. */
export function uncoveredWork(
  runId: string,
  gaps: KnownGap[],
  answer: UncoveredAnswer,
): StudioChange[] {
  const byId = new Map(gaps.map((g) => [g.id, g]));
  const used = new Set<string>();
  return answer.work.flatMap((w) => {
    const mine = [...new Set(w.gaps)].flatMap((id) => {
      const g = byId.get(id);
      return g && !used.has(id) ? [g] : [];
    });
    const lead =
      mine.find((g) => !g.live && g.cap.gap?.goalId) ?? mine.find((g) => !g.live) ?? mine[0];
    if (!lead?.cap.gap) return [];
    for (const g of mine) used.add(g.id);
    // A gap's line can name problems other work closes; the answer says only what this one does.
    const line = w.line || mine.map((g) => g.cap.gap?.line ?? "").join(" ");
    const cap = { ...lead.cap, gap: { ...lead.cap.gap, line: line.slice(0, 1_000) } };
    const made = gapWork(runId, randomUUID(), lead.area || w.area || "Other", cap);
    if (!made?.epic) return [];
    const title = w.title.replace(/[.\s]+$/, "");
    return [
      {
        ...made,
        title: `Add epic ${title} to ${lead.cap.name}`,
        capability: { ...lead.cap, epics: [] },
        after: title,
        epic: {
          ...made.epic,
          title,
          source: { ...made.epic.source, label: WORDED },
          stories: made.epic.stories.map((s) => ({
            ...s,
            title,
            acceptanceCriteria: w.criteria,
          })),
        },
      },
    ];
  });
}

/**
 * The gaps the answer never accounted for, so skipping one can't lose it: one of high impact
 * becomes work as it stands (`gap-titles.ts` words it), any other is listed on the run. So is one
 * the answer calls not worth work, with its reason. One that holds back a goal of the vision always
 * becomes work, unless the person turned work on it down.
 */
export function unaccounted(
  runId: string,
  gaps: KnownGap[],
  answer: UncoveredAnswer,
  works: { title: string; text: string }[] = [],
  /** Capabilities this run broke down into work, each from its own gap. */
  brokenDown: Set<string> = new Set(),
  /** Capabilities with work the person turned down. */
  turnedDown: Set<string> = new Set(),
): {
  changes: StudioChange[];
  leftOut: { title: string; why: string }[];
  /** The gaps that count as covered by other work. */
  covered: KnownGap[];
} {
  const covered: KnownGap[] = [];
  const inWork = new Set(answer.work.flatMap((w) => w.gaps));
  const rest = new Map(answer.rest.map((r) => [r.gap, r]));
  const changes: StudioChange[] = [];
  const leftOut: { title: string; why: string }[] = [];
  for (const g of gaps) {
    const said = rest.get(g.id);
    if (inWork.has(g.id)) {
      covered.push(g);
      continue;
    }
    // "Replace placeholder pages" doesn't build a booking form: what is missing whole counts as
    // covered only by work that speaks of it.
    const by = said?.by ? works.find((w) => overlap(w.title, said.by ?? "") >= SAME) : null;
    if (
      (by && (g.cap.state !== "missing" || speaksOf(by.text, g.cap.name))) ||
      ((!said || said.by) && brokenDown.has(g.cap.id))
    ) {
      covered.push(g);
      continue;
    }
    const title = `${g.cap.name}: ${g.cap.gap?.line ?? ""}`.slice(0, 400);
    const forGoal = Boolean(g.cap.gap?.goalId) && !turnedDown.has(g.cap.id);
    const work =
      forGoal || ((!said || said.by) && g.cap.gap?.impact === "high")
        ? gapWork(runId, randomUUID(), g.area || "Other", g.cap)
        : null;
    if (work) changes.push(work);
    else leftOut.push({ title, why: said?.why || "Not matched to any work" });
  }
  return { changes, leftOut, covered };
}

/** Whether a piece of work names most of what a gap is about. */
function speaksOf(work: string, gap: string): boolean {
  const words = wordsOf(gap, 12);
  const said = work.toLowerCase();
  return words.filter((w) => said.includes(w)).length * 2 > words.length;
}

/** The work a gap may be covered by: its title, and all it says, with its checks when asked. */
function worksOf(doc: StudioDoc, changes: StudioChange[], checks = false) {
  type Story = { title: string; summary: string; acceptanceCriteria: string[] };
  type Work = { title: string; summary: string; stories: Story[] };
  const epics: Work[] = [
    ...[...changes, ...doc.changes.filter((c) => c.status === "rejected")].flatMap((c): Work[] =>
      c.epic
        ? [c.epic]
        : c.story
          ? [{ title: c.story.title, summary: "", stories: [c.story] }]
          : [],
    ),
    ...doc.domains.flatMap((d) => d.capabilities.flatMap((c) => c.epics)),
  ];
  return epics.map((e) => ({
    title: e.title,
    text: [
      e.title,
      e.summary,
      ...e.stories.flatMap((s) => [s.title, s.summary, ...(checks ? s.acceptanceCriteria : [])]),
    ].join(" "),
  }));
}

/** Work for the known gaps nothing covers. An outage adds nothing and says so on the run. */
export async function coverGaps(
  studio: StudioService,
  projectId: string,
  runId: string,
  doc: StudioDoc,
  proposed: StudioDomain[],
  changes: StudioChange[],
  onUsage: (u: StudioUsage) => void,
  broken: BrokenRequest[] = [],
): Promise<{ changes: StudioChange[]; leftOut: { title: string; why: string }[] }> {
  const gaps = knownGaps(doc, proposed, broken);
  if (gaps.length === 0) return { changes: [], leftOut: [] };
  const prompt = [
    "Below are the known gaps of a product, each checked in its code, and the work already proposed, planned or turned down.",
    "Find the gaps no listed work closes, and name the work that closes them. A gap is closed when the work, done as titled, would fix what its line says; shared work (one that fixes every search box, or paging on every list) closes it on every screen it names or plainly includes. Work turned down stays turned down: don't propose it again.",
    "When listed work closes only part of a gap, propose just the rest.",
    "",
    "Rules:",
    "- Join gaps that one piece of work would close, and gaps that say the same thing in different words. Never join unrelated ones to shorten the list.",
    "- Small dead ends (links to pages that don't exist, buttons that do nothing) are one piece of work together, with a check for each.",
    "- Leave out gaps the product's users wouldn't notice, wording and polish, and anything a line doesn't clearly show is missing or broken.",
    "- The most valuable first: broken things and dead ends people hit, then what the old app does and this one can't.",
    '- "title": the work as a short action a product owner understands, under 70 characters, starting with a verb, no file names or jargon.',
    "- \"line\": in one or two sentences, what a person can't do today that this work fixes. Leave out every problem in the gap's line that listed work already closes.",
    '- "criteria": 1 to 5 checks a tester could do as a user, one sentence each, only on what the gap\'s line says.',
    '- "area": the business area it belongs to, from the areas listed.',
    "",
    '- "rest": every known gap you put in no work, one entry each: "by" is the title of the listed work that closes it, copied as listed; or "by" null and "why" in a few words when it isn\'t worth work. Something the old app does that is missing here is always worth work unless listed work builds it. Account for every gap, by its id.',
    "",
    'Answer as {"work": [{"title", "gaps": ["G1"], "line", "area", "criteria": ["..."]}], "rest": [{"gap": "G2", "by", "why"}]}.',
    "",
    `## Areas\n${proposed.map((d) => `- ${d.name}`).join("\n")}`,
    "",
    `## Work\n${workLines(doc, changes).join("\n") || "None yet."}`,
    "",
    "## Known gaps",
    ...gaps.map(
      (g) =>
        `[${g.id}] ${g.live ? "In the old app" : g.area || "What a screen sends"} › ${g.cap.name} (${g.cap.state}, ${g.cap.gap?.impact}): ${g.cap.gap?.line}`,
    ),
  ].join("\n");
  const asked = await askJson(
    studio,
    projectId,
    "studio.coverage",
    "You check that no known gap in a product is forgotten. Answer with one JSON object and nothing else.",
    prompt,
    Answer,
    { onUsage },
  );
  if (!asked.ok) {
    const why = "Couldn't be matched to the proposed work. Look again to include them.";
    return { changes: [], leftOut: [{ title: "Gaps outside the proposed work", why }] };
  }
  const brokenDown = new Set(
    changes.flatMap((c) => (c.op === "add-epic" && c.capabilityId ? [c.capabilityId] : [])),
  );
  const turnedDown = new Set(
    doc.changes.flatMap((c) => (c.status === "rejected" && c.capabilityId ? [c.capabilityId] : [])),
  );
  const works = worksOf(doc, changes);
  const missed = unaccounted(runId, gaps, asked.data, works, brokenDown, turnedDown);
  const found = [...uncoveredWork(runId, gaps, asked.data), ...missed.changes];
  // Work on a gap may fix one of the problems it names: the others are work too.
  const all = worksOf(doc, [...changes, ...found], true);
  const rest = await looseEnds(studio, projectId, runId, missed.covered, all, onUsage);
  return { changes: [...found, ...rest], leftOut: missed.leftOut };
}
