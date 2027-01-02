import type { StudioEpic } from "@codefactory/contracts";

/**
 * An epic's summary is read by the product owner deciding on it. The panel, which argues about
 * order, sizes and who reviews what, sometimes leaves that in the summary too. Those sentences
 * are notes for whoever builds it, so they move to the first story, and nothing is lost.
 */

const NOTE = new RegExp(
  [
    // How the work is ordered, sized or split.
    String.raw`\bepics?\b`,
    String.raw`\bthis (?:story|spike)\b`,
    String.raw`\b(?:ranked|prioriti[sz]ed|sequenced) (?:below|above|after|before|behind)\b`,
    String.raw`\b(?:not (?:yet )?|un)(?:estimated|sized)\b`,
    String.raw`^BLOCKED\b`,
    // What the panel was shown, and who reviews the code.
    String.raw`\bin the evidence\b`,
    String.raw`\bprotected[- ](?:path|glob)`,
    String.raw`\bglobs?\b`,
    String.raw`\bhuman (?:reviewer|review|should review)\b`,
    // Code: a path, a file, an endpoint.
    String.raw`(?:^|\s)[\w.@*-]+/[\w.@*()-]+/[\w.@*()/-]+`,
    String.raw`\b[\w-]+\.(?:tsx?|jsx?|mjs|py|java|cs|go|rb|php|sql)\b`,
    String.raw`\b(?:GET|POST|PUT|PATCH|DELETE) /`,
    String.raw`\bno (?:backend|frontend|API) changes?\b`,
  ].join("|"),
  "i",
);

const sentences = (s: string) =>
  s
    .split(/(?<=[.!?])\s+(?=[A-Z*"'(])/)
    .map((x) => x.trim())
    .filter(Boolean);

/** A summary's sentences for the person deciding, and those for whoever builds it. */
export function splitNotes(summary: string): { says: string; notes: string } {
  const all = sentences(summary);
  const notes = all.filter((s) => NOTE.test(s));
  return { says: all.filter((s) => !NOTE.test(s)).join(" "), notes: notes.join(" ") };
}

/** The epic with its build notes on its first story, unless it has none or says nothing else. */
export function withNotesInStory(epic: StudioEpic): StudioEpic {
  const [first, ...rest] = epic.stories;
  const { says, notes } = splitNotes(epic.summary);
  if (!says || !notes || !first) return epic;
  const summary = [first.summary, notes].filter(Boolean).join("\n\n").slice(0, 4_000);
  return { ...epic, summary: says, stories: [{ ...first, summary }, ...rest] };
}
