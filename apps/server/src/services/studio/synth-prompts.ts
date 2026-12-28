import type {
  StudioCapability,
  StudioChange,
  StudioDoc,
  StudioEvidence,
  StudioGoal,
} from "@codefactory/contracts";
import { z } from "zod";
import { someText, text, upTo } from "./lenient";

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

export function mapBrief(
  doc: StudioDoc,
  vision: { text: string; goals: StudioGoal[] } | null,
  focus: string,
  greenfield = false,
): string {
  const asIs = (doc.codebase?.asIs ?? []).flatMap((d) => [
    `- ${d.name}`,
    ...d.capabilities.map(
      (c) => `  - ${c.name}: ${c.summary}${c.units.length ? ` (in ${c.units.join(", ")})` : ""}`,
    ),
  ]);
  const map = doc.domains.flatMap((d) => [
    `- Domain ${d.name}`,
    ...d.capabilities.map(
      (c) => `  - [${c.id}] ${c.name} (${c.state}, ${c.epics.length} epics): ${c.summary}`,
    ),
  ]);
  return [
    "Settle the product's map: business domains, each with the capabilities the product has or needs, judged from all the evidence below (the sources and the code).",
    "",
    "Rules:",
    '- "users": who uses this product, as roles the vision, the sources or the code name (a few words each). Only roles the material names: never assume an industry or users it doesn\'t show. An empty list when it names none.',
    "- A domain is a business area of this product, named in its own words. A capability is something the product does for its users within it.",
    '- Keep every capability already on the map that the evidence still supports, with its "id" exactly as given and its name unless the evidence calls for a better one. A new capability has "id": null.',
    '- Two capabilities on the map that are really one: keep one and list the other\'s id in its "mergeIds".',
    '- "state": "built" (the code clearly does it), "partial" or "missing", from the code evidence.',
    '- For partial or missing, "gap": {"impact": "high" | "medium" | "low" (high when it holds back a vision goal most), "line": one sentence on what it holds back, "goalId"}.',
    '- "evidence": the ids of the evidence that backs each capability. Every piece of evidence should back one capability; leave out only what backs none.',
    '- "conflicts": where two sources disagree (for example two thresholds for the same rule), name it and quote each side with its evidence id. Leave out conflicts the person already settled.',
    "- Don't invent rules the evidence doesn't state.",
    "- Propose only what adds value to the product. Keep a capability's name, summary and domain exactly as they are unless the evidence changes what it means: no rewording, renaming or regrouping for tidiness.",
    focus ? `- Settle only this area: ${focus}. Leave every other domain out.` : "",
    "",
    'Answer as {"summary": "two sentences on what changed", "users": ["..."], "domains": [{"name", "summary", "capabilities": [{"id", "name", "summary", "state", "gap", "evidence": [], "mergeIds": []}]}], "conflicts": [{"capabilityId", "title", "sides": [{"evidenceId", "says"}]}]}.',
    "",
    "## Vision",
    goals(vision),
    "",
    "## What the code already does (the current-state map)",
    greenfield
      ? 'There is no existing code: everything is still to build, so every capability is "missing".'
      : asIs.length
        ? asIs.join("\n")
        : "Not mapped.",
    "",
    "## The map now",
    map.length ? map.join("\n") : "Empty: this is the first synthesis.",
    "",
    "## Conflicts the person settled",
    settled(doc.changes),
    "",
    "## Evidence",
    evidenceLines(doc, doc.evidence),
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
    "Rules:",
    "- An epic is a body of work toward the capability; a story is small enough for one pull request.",
    "- Each story has 2 to 5 acceptance criteria written so a test can check them. Quote a rule's clause in its criterion where the evidence gives one.",
    '- Keep the epics and stories already there, with their "id" exactly as given; a new one has "id": null. Don\'t drop a story the person decided on.',
    '- Each epic has a "source": kind "goal" (ref = the goal id), "source" (ref = the evidence id; label = the clause or section, such as "Security policy 4.2") or "code".',
    '- "evidence": the ids of the evidence each epic and story rests on.',
    "- Only work the evidence or a vision goal calls for. Don't repeat what the code already does.",
    "- Keep an existing story's wording as it is unless the evidence changes what it must do: no rewording for style.",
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
    "## Vision",
    goals(vision),
    "",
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

export const VERIFY_SYSTEM = [
  "You are the codebase analyst on a product team. You check one capability against the code that matches it.",
  "Answer with one JSON object and nothing else.",
].join(" ");

export const VerifyAnswer = z.object({
  state: z.enum(["built", "partial", "missing"]).catch("partial"),
  line: text(1_000).default(""),
  code: upTo(z.object({ location: someText(300), claim: someText(1_000) }), 20).default([]),
});
export type VerifyAnswer = z.infer<typeof VerifyAnswer>;

/** The code check of one capability: is it built, partly built or missing, and where. */
export function verifyBrief(
  doc: StudioDoc,
  domain: string,
  cap: StudioCapability,
  units: string[],
  code: { at: string; text: string }[],
): string {
  const mine = doc.evidence.filter((e) => cap.evidence.includes(e.id) || e.capabilityId === cap.id);
  return [
    `Check the capability "${domain} › ${cap.name}" against the code below.`,
    "",
    '- "state": "built" (the code does it), "partial" (some of it) or "missing" (nothing that does it).',
    '- "line": one sentence on why, naming the files.',
    '- "code": what the code already does for it, each with "location" as path:line (from the headings below) and a one-line "claim". Leave it empty when nothing matches.',
    "Judge only from the code shown. If it shows nothing relevant, the state is missing.",
    "",
    'Answer as {"state", "line", "code": [{"location", "claim"}]}.',
    "",
    "## The capability",
    `${cap.name}: ${cap.summary}`,
    cap.gap ? `Gap the map suggests: ${cap.gap.line}` : "",
    "",
    "## Its evidence from the sources",
    evidenceLines(
      doc,
      mine.filter((e) => e.sourceId !== "code"),
      60,
    ),
    "",
    `Units searched: ${units.length ? units.join(", ") : "none matched"}.`,
    codeBlock(code),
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
