import type { StudioChange, StudioStory, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { text } from "./lenient";
import type { StudioService } from "./studio-service";
import { overlap } from "./value-gate";

/**
 * Work planned twice inside a run's proposals. Each capability is broken down on its own, so two
 * epics can both hold the same story: the value gate folds an epic another does in full, but not
 * one story of it. One call lists the stories that meet, and which make the same main change. The
 * repeated one goes, its checks and any detail only it had move to the story that stays, and what
 * is left of its epic says what it waits for, so nothing is built twice and nothing is lost. A
 * story with a page or button of its own is never a repeat: a librarian closing a loan isn't the
 * student returning it. If the call fails, every story stays.
 */

/** How alike two acceptance checks are to be the same one. */
const SAME = 0.6;
/** The most checks a story holds. */
const MOST_CHECKS = 30;

const Answer = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        by: z.string(),
        /** What would still be to build of it once the other is done; null when nothing. */
        left: text(400).nullable().default(null).catch(null),
        /** A page, list or button it puts in front of someone that the other doesn't; null for none. */
        own: text(200).nullable().default(null).catch(null),
        /** Whether both make the same main change, so `left` is only a detail of it. */
        same: z.boolean().default(false).catch(false),
      }),
    )
    .default([])
    .catch([]),
});

interface Planned {
  change: StudioChange;
  story: StudioStory;
}

const storiesOf = (c: StudioChange): StudioStory[] =>
  c.op === "add-epic" ? (c.epic?.stories ?? []) : c.op === "add-story" && c.story ? [c.story] : [];

/** Ids are made per capability, so two epics can hold stories with the same one. */
const keyOf = (c: StudioChange, s: StudioStory) => `${c.id}|${s.id}`;

const parentOf = (c: StudioChange) => c.epic?.title ?? c.title;

/** The checks of both stories, each said once. */
function joinCriteria(kept: string[], more: string[]): string[] {
  const out = [...kept];
  for (const m of more) if (!out.some((k) => overlap(k, m) >= SAME)) out.push(m);
  return out;
}

/** The proposals with each repeated story taken out, by the pairs named (repeat, the one that stays). */
export function dropRepeats(
  changes: StudioChange[],
  pairs: { repeat: Planned; by: Planned; left: string }[],
): { changes: StudioChange[]; leftOut: { title: string; why: string }[] } {
  const gone = new Set<string>();
  const stays = new Set<string>();
  const checks = new Map<string, string[]>();
  const extras = new Map<string, string[]>();
  const waits = new Map<string, string[]>();
  const leftOut: { title: string; why: string }[] = [];
  for (const { repeat, by, left } of pairs) {
    const id = keyOf(repeat.change, repeat.story);
    const to = keyOf(by.change, by.story);
    // A story another one was folded into stays, so a chain or a pair naming each other loses none.
    if (repeat.change.id === by.change.id) continue;
    if (gone.has(id) || stays.has(id) || gone.has(to)) continue;
    const joined = joinCriteria(
      checks.get(to) ?? by.story.acceptanceCriteria,
      repeat.story.acceptanceCriteria,
    );
    if (joined.length > MOST_CHECKS) continue;
    gone.add(id);
    stays.add(to);
    checks.set(to, joined);
    if (left) extras.set(to, [...(extras.get(to) ?? []), left]);
    const where = `"${by.story.title}", planned in "${parentOf(by.change)}"`;
    waits.set(repeat.change.id, [...(waits.get(repeat.change.id) ?? []), where]);
    leftOut.push({
      title: repeat.story.title,
      why: `Already part of "${by.story.title}"`.slice(0, 300),
    });
  }
  if (gone.size === 0) return { changes, leftOut };
  const settle = (c: StudioChange, s: StudioStory): StudioStory => {
    const criteria = checks.get(keyOf(c, s));
    if (!criteria) return s;
    const also = extras.get(keyOf(c, s));
    const summary = also ? `${s.summary}\n\nAlso covers: ${also.join("; ")}.` : s.summary;
    return { ...s, summary: summary.trim().slice(0, 4_000), acceptanceCriteria: criteria };
  };
  return {
    leftOut,
    changes: changes.flatMap((c) => {
      const all = storiesOf(c);
      if (!all.some((s) => gone.has(keyOf(c, s)) || checks.has(keyOf(c, s)))) return [c];
      const [first, ...rest] = all.filter((s) => !gone.has(keyOf(c, s))).map((s) => settle(c, s));
      if (!first) return [];
      if (c.op === "add-story") return [{ ...c, story: first }];
      if (!c.epic) return [c];
      const needs = waits.get(c.id);
      const note = needs ? `Build after ${needs.join(" and ")}.` : "";
      const summary = [first.summary, note].filter(Boolean).join("\n\n").slice(0, 4_000);
      const stories = [{ ...first, summary }, ...rest];
      const epic = { ...c.epic, stories };
      const after = [epic.title, epic.summary, ...stories.map((s) => `- ${s.title}`)];
      return [{ ...c, epic, after: needs ? after.filter(Boolean).join("\n") : c.after }];
    }),
  };
}

/** Finds the stories planned twice across the run's proposals and keeps each once. */
export async function withoutRepeatedStories(
  studio: StudioService,
  projectId: string,
  changes: StudioChange[],
  onUsage: (u: StudioUsage) => void,
): Promise<{ changes: StudioChange[]; leftOut: { title: string; why: string }[] }> {
  const work = changes.filter((c) => storiesOf(c).length > 0);
  if (work.length < 2) return { changes, leftOut: [] };
  // Short ids: an agent copies "E2.1" without a slip.
  const byId = new Map<string, Planned>();
  const lines = work.flatMap((change, e) => [
    `## E${e + 1} ${parentOf(change)}`,
    ...storiesOf(change).map((story, s) => {
      const id = `E${e + 1}.${s + 1}`;
      byId.set(id, { change, story });
      const checks = story.acceptanceCriteria.slice(0, 4).map((c) => `  - ${c.slice(0, 160)}`);
      return [`[${id}] ${story.title}: ${story.summary.slice(0, 350)}`, ...checks].join("\n");
    }),
  ]);
  const asked = await askJson(
    studio,
    projectId,
    "studio.story-repeats",
    "You keep a product backlog free of repeats. Answer with one JSON object and nothing else.",
    [
      "Each epic below was planned by someone who didn't see the others, so the same story may be planned in two of them. Two teams would then build it twice.",
      "Go through the epics two at a time and list every pair of stories, one from each, that change the same rule, screen or data. For each pair, compare their checks and say what would be left to build of the first once the second is done.",
      '- "id" is the story to take out and "by" the one that stays: the one in the epic it is really about, or else the one that does more.',
      '- "both": the one change both make, in a few words.',
      '- "left": what of "id" the other story does not do, in a few words; null when nothing.',
      '- "own": the page, list, button or form that "id" puts in front of someone and "by" does not, with who it is for, such as "Mark returned button for librarians". Doing the same thing from another page, or for another kind of person, is one of its own. null when "id" adds none.',
      '- "same": true only when both make the same main change to the same screen or rule, so two people would write the same code twice, and "left" is at most a detail or an extra check of that change. The other story then takes over that detail. false when "left" is a screen, a control, an action, a rule or a list of its own, when one only needs or builds on the other, or when the shared part is a small step of a bigger story.',
      'Answer as {"items": [{"id": "E1.2", "by": "E3.1", "both", "left", "own", "same"}]}; an empty list when no two stories meet.',
      "",
      ...lines,
    ].join("\n"),
    Answer,
    { onUsage },
  );
  if (!asked.ok) return { changes, leftOut: [] };
  const pairs = asked.data.items.flatMap(({ id, by, left, own, same }) => {
    const repeat = same && !own?.trim() ? byId.get(id) : undefined;
    const other = byId.get(by);
    return repeat && other ? [{ repeat, by: other, left: left ?? "" }] : [];
  });
  return dropRepeats(changes, pairs);
}
