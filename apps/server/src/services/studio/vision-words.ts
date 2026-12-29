import type { StudioChangedGoal, StudioDoc } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { saidInTalk } from "./vision-talk";

/**
 * Compares a drafted vision's goals with what the person said, since whoever wrote the draft
 * doesn't notice its own slips: a word swapped for a narrower one, or something the agent said in
 * the brainstorm taken for the person's answer. The person sees each before saving.
 */

const Answer = z.object({
  goals: upTo(
    z.object({
      id: someText(20),
      said: text(600).default(""),
      why: text(600).default(""),
      better: upTo(someText(600), 3).default([]),
    }),
    60,
  ),
});

/** What the waiting draft was written from, or null when there is no draft to compare. */
export function draftSource(doc: StudioDoc): string | null {
  const { draft, talk } = doc.vision;
  if (draft?.status !== "ready") return null;
  if (draft.from === "paragraph") return draft.paragraph || null;
  return talk?.turns.length ? saidInTalk(talk) : null;
}

function prompt(source: string, talk: boolean, goals: string[], before: string): string {
  return [
    `Someone described what they want their product to become, and the goals below were written from it. Find each goal that says something the person didn't: it means more, less or something else than their words.`,
    "",
    "Look for:",
    '- a name or term swapped for a more specific or a different one ("their card" written as "bank card");',
    "- something they left open that the goal decides for them;",
    "- a limit, a condition or a kind of person added, dropped or changed.",
    "",
    'Other wording for the same thing is fine, and so is plain grammar or a goal split in two. A detail is theirs when they said it anywhere, not only in one place. Most goals are fine: list only those the person might read and say "that\'s not what I meant".',
    ...(talk
      ? [
          'The person\'s words are what follows "Person:", and the suggestions they said yes to. "Asked:" is a question put to them: read a short answer with it, but what the question assumes or offers as an example is not theirs unless the answer takes it up. Go through the goals that rest on a short answer with care: a goal that takes its detail from the question goes on the list.',
        ]
      : []),
    ...(before
      ? ["A goal that comes from the vision as it was before is fine too, unless they changed it."]
      : []),
    "",
    "For each one:",
    '- "said": the person\'s own words on it, copied exactly from what they said; empty when they said nothing on it.',
    '- "why": what the goal changes or decides, in one plain sentence to the person ("You said their card; this says bank card.").',
    '- "better": the goal again, as close to their words as it can be, leaving open what they left open. Empty when nothing they said supports a goal here.',
    "",
    'Answer as {"goals": [{"id": "g1", "said": "", "why": "", "better": [""]}]}; {"goals": []} when all are fine.',
    "",
    "# What the person said",
    source,
    "",
    ...(before ? ["# The vision as it was before", before.slice(0, 20_000), ""] : []),
    "# Goals",
    ...goals.map((g, i) => `[g${i + 1}] ${g}`),
  ].join("\n");
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The goals that say something the person didn't; null when they couldn't be compared. */
export async function changedGoals(
  studio: StudioService,
  projectId: string,
  source: string,
  goals: string[],
  before: string,
): Promise<StudioChangedGoal[] | null> {
  const talk = studio.doc(projectId).vision.draft?.from === "talk";
  const asked = await askJson(
    studio,
    projectId,
    "studio.vision-words",
    "You check that a product's goals say what its owner said, no more and no less. Answer with one JSON object and nothing else.",
    prompt(source, talk, goals, before),
    Answer,
  );
  if (!asked.ok) return null;
  const all = plain(source);
  const seen = new Set<string>();
  return asked.data.goals.flatMap((g) => {
    const goal = goals[Number(/^g(\d+)$/.exec(g.id)?.[1] ?? 0) - 1];
    if (!goal || !g.why || seen.has(goal)) return [];
    seen.add(goal);
    // Never shown as the person's words unless they are.
    const said = g.said && all.includes(plain(g.said)) ? g.said : "";
    return [{ goal, said, why: g.why, better: g.better.filter((b) => b !== goal) }];
  });
}
