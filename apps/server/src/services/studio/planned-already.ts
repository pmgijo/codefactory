import type {
  StudioChange,
  StudioDoc,
  StudioStory,
  StudioStoryProgress,
  StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { ALREADY_IN_BACKLOG } from "./coverage";
import { text } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * Proposed stories the backlog already plans in other words. `dropInBacklog` compares titles, so
 * "Let admins take an event off the site" passed beside a planned "Let staff unpublish events".
 * Here an agent compares what each story would change with the planned ones still to be built. One
 * with nothing left to build goes; one that adds to a planned story stays and says what it waits
 * for. Finished work hides nothing: a gap found after it was merged is still a gap. If a call
 * fails, its stories stay.
 */

/** Proposed stories compared in one request, and requests at the same time. */
const BATCH = 15;
const LANES = 3;

const Answer = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        /** The planned story that makes the same change, or null. */
        by: z.string().nullable().default(null).catch(null),
        /** What the proposed story does that the planned one doesn't; null when nothing. */
        left: text(400).nullable().default(null).catch(null),
      }),
    )
    .default([])
    .catch([]),
});

/** The backlog's stories still to be built: not turned down, and not merged or closed. */
export function openStories(
  doc: StudioDoc,
  progress: Record<string, StudioStoryProgress>,
): StudioStory[] {
  return doc.domains
    .flatMap((d) => d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)))
    .filter(
      (s) => s.status !== "rejected" && !["merged", "closed"].includes(progress[s.id]?.stage ?? ""),
    );
}

const storiesOf = (c: StudioChange): StudioStory[] =>
  c.status !== "pending"
    ? []
    : c.op === "add-epic"
      ? (c.epic?.stories ?? [])
      : c.op === "add-story" && c.story
        ? [c.story]
        : [];

const said = (s: StudioStory) =>
  [
    `${s.title}: ${s.summary.slice(0, 350)}`,
    ...s.acceptanceCriteria.slice(0, 5).map((c) => `  - ${c.slice(0, 160)}`),
  ].join("\n");

/** The proposals without the stories an open one of the backlog already does. */
export async function withoutPlanned(
  studio: StudioService,
  projectId: string,
  planned: StudioStory[],
  changes: StudioChange[],
  onUsage: (u: StudioUsage) => void,
): Promise<{ changes: StudioChange[]; leftOut: { title: string; why: string }[] }> {
  const mine = changes.flatMap((c) =>
    storiesOf(c).map((story) => ({ key: `${c.id}|${story.id}`, story })),
  );
  if (mine.length === 0 || planned.length === 0) return { changes, leftOut: [] };
  // Short ids: an agent copies "B12" without a slip.
  const backlog = new Map(planned.map((s, i) => [`B${i + 1}`, s]));
  const found = new Map<string, { by: StudioStory; left: string }>();
  const batches: (typeof mine)[] = [];
  for (let n = 0; n < mine.length; n += BATCH) batches.push(mine.slice(n, n + BATCH));
  await eachLimited(batches, LANES, async (batch) => {
    const byId = new Map(batch.map((m, i) => [`P${i + 1}`, m]));
    const asked = await askJson(
      studio,
      projectId,
      "studio.planned-already",
      "You keep a product backlog free of repeats. Answer with one JSON object and nothing else.",
      [
        "The backlog below is already planned. Someone who may not have seen it proposed more work.",
        "For each proposed story, find the planned story that changes the same thing, if there is one, and say what would be left to build of the proposed story once the planned one is done.",
        '- "by": the id of the planned story that makes the same main change to the same screen, rule or data, whatever words it uses ("take an event off the site" is "unpublish events"). null when none does. Work on another record, another screen or for another kind of person is not the same change.',
        '- "left": what the proposed story does that the planned one doesn\'t, in a few words. A planned story that names several records or screens does all of them, and one for every or all of a kind ("every search box", "the five public lists") does each of that kind, named or not. Not being sure it is included is not something left. null when nothing is left, or only wording or an extra check of the same change.',
        'Answer as {"items": [{"id": "P1", "by": "B4", "left"}]}, one for each proposed story.',
        "",
        "## The backlog",
        ...[...backlog].map(([id, s]) => `[${id}] ${said(s)}`),
        "",
        "## Proposed",
        ...[...byId].map(([id, m]) => `[${id}] ${said(m.story)}`),
      ].join("\n"),
      Answer,
      { onUsage },
    );
    if (!asked.ok) return;
    for (const i of asked.data.items) {
      const m = byId.get(i.id);
      const by = backlog.get(i.by ?? "");
      if (m && by) found.set(m.key, { by, left: i.left?.trim() ?? "" });
    }
  });
  const leftOut: { title: string; why: string }[] = [];
  const settle = (c: StudioChange, s: StudioStory): StudioStory[] => {
    const hit = found.get(`${c.id}|${s.id}`);
    if (!hit) return [s];
    if (!hit.left) {
      leftOut.push({
        title: s.title,
        why: `${ALREADY_IN_BACKLOG}: "${hit.by.title}"`.slice(0, 300),
      });
      return [];
    }
    const note = `Build after "${hit.by.title}", already planned. This adds: ${hit.left.replace(/[.\s]+$/, "")}.`;
    return [{ ...s, summary: `${s.summary}\n\n${note}`.trim().slice(0, 4_000) }];
  };
  return {
    changes: changes.flatMap((c): StudioChange[] => {
      const all = storiesOf(c);
      if (!all.some((s) => found.has(`${c.id}|${s.id}`))) return [c];
      const stories = all.flatMap((s) => settle(c, s));
      const [first] = stories;
      if (!first) return [];
      if (c.op === "add-story") return [{ ...c, story: first }];
      if (!c.epic) return [c];
      const epic = { ...c.epic, stories };
      if (stories.length === all.length) return [{ ...c, epic }];
      const after = [epic.title, epic.summary, ...stories.map((s) => `- ${s.title}`)];
      return [{ ...c, epic, after: after.filter(Boolean).join("\n") }];
    }),
    leftOut,
  };
}
