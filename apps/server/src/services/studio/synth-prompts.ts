import {
  STUDIO_CODE_SOURCE,
  type StudioArea,
  type StudioCapability,
  type StudioChange,
  type StudioDoc,
  type StudioEvidence,
  type StudioGoal,
} from "@codefactory/contracts";
import { z } from "zod";
import { someText, text, upTo } from "./lenient";
import { canAsk, sourceUses } from "./source-use";

/** The prompts and answers of a synthesis: the map, then each capability's breakdown. */

export const SYNTH_SYSTEM = [
  "You are the lead product analyst on a team that maps what a software product does and what it still needs.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Ids = upTo(z.string(), 200).default([]);

const Gap = z
  .object({
    impact: z.enum(["high", "medium", "low"]).catch("medium"),
    line: someText(1_000),
    goalId: z.string().nullable().default(null),
  })
  .nullable()
  .default(null)
  .catch(null);

export const MapAnswer = z.object({
  summary: text(2_000).default(""),
  users: z
    .array(someText(200))
    .transform((a) => a.slice(0, 12))
    .default([])
    .catch([]),
  domains: z
    .array(
      z.object({
        name: someText(200),
        summary: text(2_000).default(""),
        capabilities: z
          .array(
            z.object({
              id: z.string().nullable().default(null),
              name: someText(200),
              summary: text(2_000).default(""),
              state: z.enum(["built", "partial", "missing"]).catch("partial"),
              gap: Gap,
              evidence: Ids,
              mergeIds: Ids,
            }),
          )
          .transform((a) => a.slice(0, 60))
          .default([]),
      }),
    )
    .transform((a) => a.slice(0, 40)),
  conflicts: z
    .array(
      z.object({
        capabilityId: z.string().nullable().default(null),
        title: someText(400),
        sides: z
          .array(z.object({ evidenceId: z.string(), says: someText(1_000) }))
          .min(2)
          .transform((a) => a.slice(0, 6)),
      }),
    )
    .transform((a) => a.slice(0, 30))
    .default([])
    .catch([]),
});
export type MapAnswer = z.infer<typeof MapAnswer>;

const Story = z.object({
  id: z.string().nullable().default(null),
  title: someText(300),
  summary: text(4_000).default(""),
  acceptanceCriteria: upTo(someText(1_000), 12).default([]),
  evidence: Ids,
});

export const BreakdownAnswer = z.object({
  epics: z
    .array(
      z.object({
        id: z.string().nullable().default(null),
        title: someText(300),
        summary: text(4_000).default(""),
        source: z
          .object({
            kind: z.enum(["goal", "source", "code"]).catch("code"),
            ref: z.string().nullable().default(null),
            label: text(300).default(""),
          })
          .default({ kind: "code", ref: null, label: "" }),
        evidence: Ids,
        stories: z
          .array(Story)
          .transform((a) => a.slice(0, 15))
          .default([]),
      }),
    )
    .transform((a) => a.slice(0, 12)),
});
export type BreakdownAnswer = z.infer<typeof BreakdownAnswer>;

/** Evidence as the panel reads it: one line each, with its id, source and what it backs. */
export function evidenceLines(doc: StudioDoc, evidence: StudioEvidence[], max = 600): string {
  const title = new Map(doc.sources.map((s) => [s.id, s.title]));
  const cap = new Map(doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name])));
  // Findings the person dismissed are left out of every brief.
  const dismissed = new Set(doc.dismissed);
  evidence = evidence.filter((e) => !dismissed.has(e.id));
  const lines = evidence.slice(0, max).map((e) => {
    const from = e.sourceId === "code" ? "Code" : (title.get(e.sourceId) ?? "Source");
    const backs = e.capabilityId ? (cap.get(e.capabilityId) ?? "unmapped") : "unmapped";
    return `[${e.id}] (${from}${e.location ? `, ${e.location}` : ""}) ${e.kind}: ${e.claim} → ${backs}`;
  });
  if (evidence.length > max) lines.push(`(${evidence.length - max} more not shown)`);
  return lines.join("\n") || "None.";
}

function goals(vision: { text: string; goals: StudioGoal[] } | null): string {
  return vision
    ? [
        vision.text.slice(0, 8_000),
        "",
        "Goal ids:",
        ...vision.goals.map((g) => `- ${g.id}: ${g.title}`),
      ].join("\n")
    : "No vision file yet.";
}

/** Conflicts the person already settled, so the panel doesn't raise them again. */
function settled(changes: StudioChange[]): string {
  const done = changes.filter(
    (c) => (c.op === "conflict" || c.op === "dispute") && c.status === "accepted" && c.resolution,
  );
  return done.length ? done.map((c) => `- ${c.title}: ${c.resolution}`).join("\n") : "None.";
}

/** Findings that can point at a gap: what sources say and what is unfinished in the code. */
export function gapEvidence(doc: StudioDoc): StudioEvidence[] {
  const says = doc.evidence.filter((e) => e.sourceId !== STUDIO_CODE_SOURCE).filter(canAsk(doc));
  const unfinished = doc.evidence.filter(
    (e) => e.sourceId === STUDIO_CODE_SOURCE && e.claim.startsWith("Not finished in "),
  );
  return [...unfinished, ...says];
}

/** The map as it stands, a line per capability with its id and what is unfinished. */
export function mapNow(doc: StudioDoc): string {
  const lines = doc.domains.flatMap((d) => [
    `- Area ${d.name}`,
    ...d.capabilities.map(
      (c) =>
        `  - [${c.id}] ${c.name} (${c.state}${c.epics.length ? `, ${c.epics.length} epics` : ""}): ${c.summary}${c.gap ? ` Gap: ${c.gap.line}` : ""}`,
    ),
  ]);
  return lines.join("\n") || "Empty: nothing is built or planned yet.";
}

const START = {
  new: "This is a new product.",
  improve: "This is an existing product being improved.",
  modernise:
    "This product modernises an app people use today: it has to do what the old app does before they can switch over, and then more. What the old app has and this one lacks comes first.",
} as const;

export function mapBrief(
  doc: StudioDoc,
  vision: { text: string; goals: StudioGoal[] } | null,
  focus: string,
  greenfield = false,
  area: Pick<StudioArea, "kind" | "name" | "summary"> | null = null,
): string {
  return [
    greenfield
      ? "Settle the product's map: business areas, each with the capabilities the product needs, from the vision and the evidence below. There is no existing code: everything is still to build."
      : "The map below already holds what the product does, read from all of its code. Name what is still missing or doesn't work: the gaps worth closing next, for the people who use the product.",
    doc.start ? START[doc.start] : "",
    "",
    greenfield
      ? "A capability is something the product does for its users, named in a few words of its own vocabulary."
      : "A gap is something a person can't do, can't finish or is misled by. Judge what matters as the owner of this product would: every gap worth closing belongs here, and nothing its users wouldn't notice. Leave out what works.",
    'Each rests on something below, never on general good practice: a vision goal ("goalId"), or what a source says or the code leaves unfinished ("evidence", by id). Each is checked against the code next, so say what you believe.',
    "",
    "In the answer:",
    '- "capabilities": one on the map keeps its "id" and name; a new one, when nothing on the map covers it, has "id": null. Join what one piece of work would close. Use the areas on the map unless nothing fits.',
    '- "state": "missing" (nothing does it) or "partial".',
    '- "gap": {"impact", "line", "goalId"}. "line" says in one plain sentence, for someone who doesn\'t read code, what a person can\'t do and what it costs them. "impact" is "high" when it breaks something people rely on or blocks a goal, "medium" when they work around it, else "low".',
    '- "mergeIds": other capabilities on the map that are really this one.',
    '- "users": the roles who use the product, as the material names them.',
    '- "conflicts": two sources that disagree on what the product should do, each side with its evidence id. Code that doesn\'t do what is asked for is a gap, not a conflict.',
    area
      ? `- This is one ${area.kind} of a larger product: ${area.name}${area.summary ? ` (${area.summary})` : ""}. Everything below is about it; stay within it.${area.kind === "area" ? ` New capabilities go under "${area.name}".` : ""}`
      : focus
        ? `- Look only at this area: ${focus}.`
        : "",
    "",
    'Answer as {"summary": "two sentences on what matters most", "users": ["..."], "domains": [{"name", "summary", "capabilities": [{"id", "name", "summary", "state", "gap", "evidence": [], "mergeIds": []}]}], "conflicts": [{"capabilityId", "title", "sides": [{"evidenceId", "says"}]}]}.',
    "",
    "## Vision",
    goals(vision),
    "",
    "## The map now",
    mapNow(doc),
    "",
    "## Conflicts the person settled",
    settled(doc.changes),
    "",
    sourceUses(doc),
    "## Evidence: what is unfinished in the code, and what the sources say",
    evidenceLines(doc, gapEvidence(doc)),
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}

export function describeMap(a: MapAnswer): string {
  return [
    a.summary || `${a.domains.length} domains.`,
    ...a.domains.flatMap((d) => [
      `Domain ${d.name}:`,
      ...d.capabilities.map(
        (c) =>
          `- ${c.name} (${c.state}${c.id ? "" : ", new"}${c.mergeIds.length ? `, merges ${c.mergeIds.length}` : ""})${c.gap ? `: ${c.gap.line}` : ""}`,
      ),
    ]),
    ...a.conflicts.map((c) => `Conflict: ${c.title}`),
  ].join("\n");
}

export function breakdownBrief(
  doc: StudioDoc,
  domain: string,
  cap: StudioCapability,
  vision: { text: string; goals: StudioGoal[] } | null,
  code: { at: string; text: string }[] = [],
  /** Other gaps being planned on their own at the same time. */
  apart: StudioCapability[] = [],
): string {
  const mine = doc.evidence.filter((e) => cap.evidence.includes(e.id) || e.capabilityId === cap.id);
  const existing = cap.epics.flatMap((e) => [
    `- Epic [${e.id}] ${e.title}`,
    ...e.stories.map(
      (s) =>
        `  - Story [${s.id}] ${s.title} (${s.status === "proposed" && !s.fromBrainstorm ? "proposed" : "decided by the person: keep it, propose an edit only if the evidence demands one"})`,
    ),
  ]);
  return [
    `Break the capability "${domain} › ${cap.name}" down into epics and stories for the team to build.`,
    "",
    "Plan the least work that really closes the gap below, on top of what the code already does. A story fits one pull request and gives a person something they can see or do; tests, documentation and refactoring come with the work and aren't stories. Usually that is one epic with a few stories.",
    "",
    "In the answer:",
    '- An epic\'s "title" is the outcome in under 70 characters, starting with a verb, such as "Let members pay online": no file names or jargon.',
    '- An epic\'s "summary" is for the product owner deciding on it: one or two plain sentences on what people can\'t do today and what they can do once it is done. Notes for whoever builds it (files, endpoints, order, sizes, what is blocked, who reviews the code) go in a story\'s "summary".',
    '- "acceptanceCriteria": what a test can check. Quote a rule\'s clause where the evidence gives one.',
    '- What is already there keeps its "id" and wording unless the evidence changes what it must do, and a story the person decided on stays. A new one has "id": null.',
    '- "source": what calls for the epic: kind "goal" (ref = the goal id), "source" (ref = the evidence id; label = the clause or section, such as "Security policy 4.2") or "code". "evidence": the ids each epic and story rests on.',
    "",
    'Answer as {"epics": [{"id", "title", "summary", "source": {"kind", "ref", "label"}, "evidence": [], "stories": [{"id", "title", "summary", "acceptanceCriteria": ["..."], "evidence": []}]}]}.',
    "",
    "## The capability",
    `${cap.name} (${cap.state}): ${cap.summary}`,
    cap.gap ? `Gap (${cap.gap.impact} impact): ${cap.gap.line}` : "",
    cap.decision?.agreed ? `The panel agreed: ${cap.decision.agreed}` : "",
    "",
    "## Already there",
    existing.length ? existing.join("\n") : "Nothing yet.",
    "",
    ...(apart.length
      ? [
          "## Planned separately",
          "Other people plan these gaps right now, each on its own. Work that closes one of them, and that the gap above doesn't name, belongs there: don't write a story for it here. When a story here needs it, say so in that story's \"summary\".",
          ...apart.slice(0, 40).map((c) => `- ${c.name}: ${(c.gap?.line ?? "").slice(0, 300)}`),
          "",
        ]
      : []),
    "## Vision",
    goals(vision),
    "",
    sourceUses(doc),
    "## Its evidence (the code check's file:line citations included)",
    evidenceLines(doc, mine, 200),
    "",
    codeBlock(code),
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}

/** The code a search found for a capability, each piece headed by its path:line. */
function codeBlock(code: { at: string; text: string }[]): string {
  return [
    "## Code that matches it (searched in the units whose profiles fit; path:line)",
    code.length
      ? code.map((c) => `### ${c.at}\n${c.text}`).join("\n\n")
      : "No matching code found.",
  ].join("\n");
}

export function describeBreakdown(a: BreakdownAnswer): string {
  return [
    `${a.epics.length} epics, ${a.epics.reduce((n, e) => n + e.stories.length, 0)} stories.`,
    ...a.epics.flatMap((e) => [
      `Epic ${e.title}${e.id ? "" : " (new)"}: ${e.summary}`,
      ...e.stories.map(
        (s) => `- ${s.title}${s.acceptanceCriteria.map((c) => `\n    · ${c}`).join("")}`,
      ),
    ]),
  ].join("\n");
}
