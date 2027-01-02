import type { StudioChange, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { someText, text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";
import { type KnownGap, uncoveredWork } from "./uncovered";

/**
 * The problems a gap names that its work leaves out. One line often holds several ("the form has
 * no minister ID, and approving never sets a password, so they can't sign in"), and work on the
 * first made the whole gap count as covered. So each gap that has work is read again, problem by
 * problem, against all that work: what none of it fixes becomes work of its own. A problem counts
 * only when the answer copies its words from the gap, so none is made up.
 */

/** Gaps read in one request, and requests at the same time. */
const BATCH = 12;
const LANES = 4;

const Answer = z.object({
  items: upTo(
    z.object({
      gap: z.string(),
      /** The words of the gap's line that name the problem. */
      words: text(600).default(""),
      title: someText(120),
      line: text(600).default(""),
      criteria: upTo(someText(300), 5).default([]),
    }),
    40,
  ).default([]),
});

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export async function looseEnds(
  studio: StudioService,
  projectId: string,
  runId: string,
  gaps: KnownGap[],
  /** All the work proposed, planned or turned down, with what it says. */
  works: { title: string; text: string }[],
  onUsage: (u: StudioUsage) => void,
): Promise<StudioChange[]> {
  const batches: KnownGap[][] = [];
  for (let n = 0; n < gaps.length; n += BATCH) batches.push(gaps.slice(n, n + BATCH));
  const out: StudioChange[] = [];
  await eachLimited(batches, LANES, async (batch) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.loose-ends",
      "You check that no known problem in a product is forgotten. Answer with one JSON object and nothing else.",
      [
        "Each gap below was found in a product's code, and has work planned or proposed. A gap's line may name several problems, and the work may fix only some of them.",
        "Take each line apart into its separate problems. For each problem, look through all the work for a piece that fixes it. List only the problems no piece fixes.",
        "",
        "- A problem is something a person can't do, or that goes wrong for them. Leave out what the line says works, what it says the code doesn't show or confirm, what it says nobody asked for, and wording or polish.",
        "- Work fixes a problem when it would be gone once that work is done as described, on every screen the work names or plainly includes: work on every search box fixes each search box, named or not. Work on the same screen that says nothing of the problem doesn't fix it. Work turned down stays turned down: count its problem as fixed.",
        "- When two gaps name the same problem, list it once.",
        '- "words": the words of the line that name the problem, copied exactly.',
        '- "title": the work that fixes it, as a short action a product owner understands, under 70 characters, starting with a verb, no file names or jargon.',
        '- "line": in one or two sentences, what a person can\'t do today that this fixes.',
        '- "criteria": 1 to 5 checks a tester could do as a user, one sentence each.',
        'Answer as {"items": [{"gap": "G1", "words", "title", "line", "criteria": ["..."]}]}; an empty list when every problem has its work.',
        "",
        "## All the work",
        ...works.map((w) => `- ${w.text.replace(/\s+/g, " ").slice(0, 900)}`),
        "",
        "## Gaps",
        ...batch.map((g) => `[${g.id}] ${g.cap.name}: ${g.cap.gap?.line}`),
      ].join("\n"),
      Answer,
      { onUsage },
    );
    if (!asked.ok) return;
    for (const i of asked.data.items) {
      const gap = batch.find((g) => g.id === i.gap);
      const words = plain(i.words);
      if (!gap || !words || !plain(gap.cap.gap?.line ?? "").includes(words)) continue;
      const work = { title: i.title, gaps: [gap.id], line: i.line, area: "", criteria: i.criteria };
      out.push(...uncoveredWork(runId, [gap], { work: [work], rest: [] }));
    }
  });
  return out;
}
