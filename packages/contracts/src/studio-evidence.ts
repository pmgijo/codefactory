import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * Product Studio's evidence layer and synthesis (`docs/product-studio.md`, "Evidence and
 * synthesis"). Adding or changing a source only reads it into evidence: short claims, each with
 * where it came from and the capability it backs. The map changes only in a synthesis, where a
 * panel of specialists weighs all the evidence and the code, debates, and proposes one set of
 * changes for the person to review.
 */

const Text = (max: number) => z.string().trim().max(max);

/** The id the code stands under as a source of evidence. */
export const STUDIO_CODE_SOURCE = "code";

export const StudioEvidenceKind = z.enum(["requirement", "rule", "pain", "goal", "fact", "code"]);
export type StudioEvidenceKind = z.infer<typeof StudioEvidenceKind>;

/** One claim read from a source, with where it came from and what it backs. */
export const StudioEvidence = z.object({
  id: Id,
  /** The source's id, or `code` for the code outline. */
  sourceId: z.string().min(1),
  /** Where in the source: a clause, section, heading or path. */
  location: Text(300).default(""),
  claim: Text(1_000).min(1),
  kind: StudioEvidenceKind.catch("fact"),
  /** The capability it backs; null while it backs none on the map ("unmapped"). */
  capabilityId: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioEvidence = z.infer<typeof StudioEvidence>;

/** How a source's evidence was last read. */
export const StudioEvidenceRead = z.object({
  status: z.enum(["reading", "done", "failed"]),
  /** Hash of the text that was read: an unchanged source isn't read again. */
  hash: z.string().nullable().default(null),
  count: z.int().nonnegative().default(0),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioEvidenceRead = z.infer<typeof StudioEvidenceRead>;

/** Tokens and cost of agent calls, as the providers report them. */
export const StudioUsage = z.object({
  calls: z.int().nonnegative().default(0),
  inputTokens: z.int().nonnegative().default(0),
  outputTokens: z.int().nonnegative().default(0),
  /** USD the providers reported; null when none reported a cost. */
  costUsd: z.number().nonnegative().nullable().default(null),
});
export type StudioUsage = z.infer<typeof StudioUsage>;

export const STUDIO_NO_USAGE: StudioUsage = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  costUsd: null,
};

/** Who speaks in a debate: the lead analyst who drafts and settles, or a specialist. */
export const StudioDebater = z.enum(["lead", "experience", "policy", "codebase", "users"]);
export type StudioDebater = z.infer<typeof StudioDebater>;

/**
 * One turn of a synthesis debate: the lead's draft, a specialist's critique (round 1), the lead's
 * revised draft, a specialist's response to it (round 2, only those with concerns left), or what
 * was agreed.
 */
export const StudioDebateTurn = z.object({
  id: Id,
  /** `check`: the codebase analyst checking one capability against the code that matches it. */
  step: z.enum(["draft", "critique", "revise", "respond", "agree", "check"]),
  /** Rounds: 1 critiques the draft; 2 and 3 answer each revision, only while concerns are open. */
  round: z.int().min(1).max(3).default(1),
  who: StudioDebater,
  /** What is being debated: "The map", or a capability's name. */
  about: Text(300).min(1),
  capabilityId: z.string().nullable().default(null),
  status: z.enum(["running", "done", "failed"]),
  verdict: z.enum(["agree", "concern", "object"]).nullable().default(null),
  /**
   * For a concern still open after a revision: whether the lead can settle it by revising
   * (`revise`), only the person can (`human`: a business choice, missing information or sources
   * that conflict), or it is a note that holds nothing up (`minor`). Null before it's asked.
   */
  concern: z.enum(["revise", "human", "minor"]).nullable().default(null),
  line: Text(1_000).default(""),
  points: z.array(Text(1_000).min(1)).max(10).default([]),
  /** Evidence ids the turn cites. */
  evidence: z.array(z.string()).max(40).default([]),
  usage: StudioUsage.nullable().default(null),
  /** When a reply couldn't be read: what came back, cut short. */
  raw: z.string().max(4_000).default(""),
  /** When it started, and when it ended; null while it runs and on turns from before it was kept. */
  at: Timestamp,
  endedAt: Timestamp.nullable().default(null),
});
export type StudioDebateTurn = z.infer<typeof StudioDebateTurn>;

/** An open choice the panel settled itself, so the person isn't asked but can check it. */
export const StudioAnswer = z.object({
  question: Text(400).min(1),
  answer: Text(1_000).min(1),
  /** Why that is a safe default, in a few words. */
  why: Text(400).default(""),
});
export type StudioAnswer = z.infer<typeof StudioAnswer>;

/**
 * What a wrong answer to a question would put at risk. Only a question with a risk reaches the
 * person; the panel answers the rest.
 */
export const StudioRisk = z.enum(["money", "law", "access", "promise"]);
export type StudioRisk = z.infer<typeof StudioRisk>;

/** What the panel settled on for a capability or epic, and where they still disagreed. */
export const StudioDecision = z.object({
  agreed: Text(2_000).default(""),
  disagreed: Text(2_000).default(""),
  /** The choices it made without asking the person. */
  answers: z.array(StudioAnswer).max(12).default([]),
  /** The synthesis run that settled it. */
  runId: z.string().nullable().default(null),
});
export type StudioDecision = z.infer<typeof StudioDecision>;

/** One side of a conflict between sources. */
export const StudioConflictSide = z.object({
  evidenceId: z.string(),
  says: Text(1_000).min(1),
});
export type StudioConflictSide = z.infer<typeof StudioConflictSide>;

/**
 * One app (module) of the repository as an agent profiled it, so a synthesis knows what each app
 * does without reading all the code. Redone only when the app's files change (`hash`).
 */
/** One thing a unit has (a feature, screen, endpoint, entity, integration) and where: path:line. */
export const StudioCodeItem = z.object({
  name: Text(300).min(1),
  at: Text(300).default(""),
});
export type StudioCodeItem = z.infer<typeof StudioCodeItem>;

export const StudioAppProfile = z.object({
  module: z.string().min(1),
  /** `waiting`: its turn to be read (`profiling`) hasn't come yet. */
  status: z.enum(["waiting", "profiling", "done", "failed"]),
  /** The folders it covers, when an area needed only some of the app; empty for all of it. */
  folders: z.array(Text(1_000)).max(1_000).default([]),
  hash: z.string().nullable().default(null),
  purpose: Text(1_000).default(""),
  /** What it already does for its users, each with where. */
  features: z.array(StudioCodeItem).max(300).default([]),
  screens: z.array(StudioCodeItem).max(1_000).default([]),
  endpoints: z.array(StudioCodeItem).max(2_000).default([]),
  /** The data it keeps (tables, entities, models). */
  entities: z.array(StudioCodeItem).max(1_000).default([]),
  /** What is started but doesn't work yet: links that lead nowhere, stubs, unfinished parts. */
  unfinished: z.array(StudioCodeItem).max(200).default([]),
  /** Shared code other units use (a UI kit, config), with nothing of its own for users. */
  support: z.boolean().default(false),
  /** Outside systems it talks to. */
  integrations: z.array(StudioCodeItem).max(30).default([]),
  /** Other units it depends on. */
  dependsOn: z.array(Text(200)).max(30).default([]),
  terms: z.array(Text(100)).max(40).default([]),
  files: z.int().nonnegative().default(0),
  /** Its code files (without tests), and how many of them an agent read. */
  codeFiles: z.int().nonnegative().default(0),
  filesRead: z.int().nonnegative().default(0),
  usage: StudioUsage.nullable().default(null),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioAppProfile = z.infer<typeof StudioAppProfile>;

/**
 * The codebase step: the repository's current state, read once and kept. Each unit is profiled by
 * its own agent (`StudioAppProfile`), then rolled up into an as-is map of what is already built,
 * across units. Refresh redoes only units whose files changed, and new ones.
 */
/**
 * What a code place of a capability is to it: "main" is the code that does the job (an API, a
 * service, an agent), "supporting" is what only shows or feeds it (screens, stubs, fixtures,
 * config, generated clients). The compare takes the main code as the capability's own.
 */
export const StudioCodeRole = z.enum(["main", "supporting"]);
export type StudioCodeRole = z.infer<typeof StudioCodeRole>;

/**
 * One capability the code read found in an area. `at` are its code places and `roles` says what
 * each is, by position (a read saved before roles, or a place without one, is main). When the
 * same name came up in several areas, `reconciled` keeps the decision on whether they do the same
 * job (one capability with code in several places) or different ones (renamed apart), so a
 * re-read keeps it; `alsoIn` names the other areas of a same one.
 */
export const StudioAsIsCapability = z.object({
  name: Text(200).min(1),
  summary: Text(1_000).default(""),
  units: z.array(Text(200)).max(20).default([]),
  at: z.array(Text(300)).max(10).default([]),
  roles: z.array(StudioCodeRole.catch("main")).max(10).default([]),
  /** What of it is started but doesn't work yet. */
  unfinished: z.array(Text(500)).max(10).default([]),
  reconciled: z
    .object({ group: Text(200).min(1), same: z.boolean() })
    .nullable()
    .catch(null)
    .default(null),
  alsoIn: z.array(Text(200)).max(20).default([]),
  /** The name it had before a decision renamed it apart (the first one, if renamed again). */
  renamedFrom: Text(200).nullable().catch(null).default(null),
  /**
   * The map capability it takes over when the map is refreshed, as the decision said: its id,
   * links, features, epics and stories stay, under this entry's name.
   */
  inherits: z.object({ mapCapabilityId: Id }).nullable().catch(null).default(null),
});
export type StudioAsIsCapability = z.infer<typeof StudioAsIsCapability>;

/**
 * Decisions on read capabilities that share a name, applied by hand to a read that already exists
 * (`POST /studio/codebase/reconcile`). Each group is "same" (one job: one entry stays, the other
 * areas are kept as `alsoIn`) or different (each entry gets its own `newName`, all distinct).
 */
export const ReconcileStudioCodebaseRequest = z.object({
  decisions: z
    .array(
      z.object({
        group: Text(200).min(1),
        same: z.boolean(),
        entries: z
          .array(
            z.object({
              area: Text(200).min(1),
              name: Text(200).min(1),
              newName: Text(200).min(1).optional(),
              /** For a "different" decision: the map capability this entry takes over. */
              inherits: z.object({ mapCapabilityId: Id }).optional(),
            }),
          )
          .min(1)
          .max(20),
      }),
    )
    .min(1)
    .max(500),
});
export type ReconcileStudioCodebaseRequest = z.infer<typeof ReconcileStudioCodebaseRequest>;

/** What a capability's code place is: its role by position, main when none was given. */
export const codeRoleAt = (c: Pick<StudioAsIsCapability, "roles">, i: number): StudioCodeRole =>
  c.roles[i] ?? "main";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The code read's entry for a map capability: the one whose area and name both match. Another
 * area's entry of that name counts only when it is the same job (reconciled as same, or naming
 * this area among its others), never merely a name shared by a different job.
 */
export function asIsEntryOf(
  asIs: { name: string; capabilities: StudioAsIsCapability[] }[],
  area: string,
  name: string,
): StudioAsIsCapability | undefined {
  const here = asIs
    .find((d) => sameName(d.name, area))
    ?.capabilities.find((c) => sameName(c.name, name));
  if (here) return here;
  return asIs
    .flatMap((d) => d.capabilities)
    .find(
      (c) =>
        sameName(c.name, name) &&
        (c.reconciled?.same === true || c.alsoIn.some((a) => sameName(a, area))),
    );
}

const pathOfPlace = (at: string) => at.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "");

/**
 * A capability's code places split by role, the main ones first: each of `refs` (code evidence
 * locations) is supporting when the entry marks that file supporting, main otherwise.
 */
export function splitByRole(
  refs: string[],
  entry: Pick<StudioAsIsCapability, "at" | "roles"> | undefined,
): { main: string[]; supporting: string[] } {
  const places = entry ? entry.at.map((at, i) => ({ at, role: codeRoleAt(entry, i) })) : [];
  const support = new Set(
    places.filter((p) => p.role === "supporting").map((p) => pathOfPlace(p.at)),
  );
  const all = [...new Set([...refs, ...places.map((p) => p.at)])];
  const isSupport = (r: string) => support.has(pathOfPlace(r));
  return { main: all.filter((r) => !isSupport(r)), supporting: all.filter(isSupport) };
}

/** A capability's code places, the main ones first, each with its role. */
export function placesByRole(
  c: Pick<StudioAsIsCapability, "at" | "roles">,
): { at: string; role: StudioCodeRole }[] {
  const all = c.at.map((at, i) => ({ at, role: codeRoleAt(c, i) }));
  return [...all.filter((p) => p.role === "main"), ...all.filter((p) => p.role !== "main")];
}

export const StudioCodebase = z.object({
  status: z.enum(["indexing", "done", "failed"]),
  /** Whether all of the code was read, or only what the areas looked at so far needed. */
  scope: z.enum(["whole", "areas"]).default("whole"),
  /** How the units were found, such as "pnpm workspace" or "top source folders". */
  how: z.string().default(""),
  units: z.int().nonnegative().default(0),
  reused: z.int().nonnegative().default(0),
  refreshed: z.int().nonnegative().default(0),
  step: z.string().nullable().default(null),
  /** When the parts started being combined into one map, so that long step shows its time. */
  combiningSince: Timestamp.nullable().default(null),
  error: z.string().nullable().default(null),
  usage: StudioUsage.default({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null }),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable().default(null),
  /** What is already built, as domains and capabilities across the units. */
  asIs: z
    .array(
      z.object({
        name: Text(200).min(1),
        capabilities: z.array(StudioAsIsCapability).max(400).default([]),
      }),
    )
    .max(400)
    .default([]),
});
export type StudioCodebase = z.infer<typeof StudioCodebase>;

/** How many of the person's questions about one change are kept, newest last. */
export const STUDIO_ASKS_KEPT = 10;

/** A question the person asked about a waiting change, and the plain answer to it. */
export const StudioAsk = z.object({
  id: Id,
  question: Text(1_000).min(1),
  answer: Text(2_000).nullable().default(null),
  status: z.enum(["running", "done", "failed"]),
  error: Text(1_000).nullable().default(null),
  at: Timestamp,
});
export type StudioAsk = z.infer<typeof StudioAsk>;

/** One possible answer to a question, by who proposes it; the panel recommends one. */
export const StudioPosition = z.object({
  who: StudioDebater,
  says: Text(1_000).min(1),
  recommended: z.boolean().default(false),
});
export type StudioPosition = z.infer<typeof StudioPosition>;

/** A question the panel may not settle: the possible answers, for the person to decide. */
export const StudioDispute = z.object({
  title: Text(400).min(1),
  /** What a wrong answer would put at risk; null on questions from before it was asked for. */
  risk: StudioRisk.nullable().default(null),
  /** What happens today and why it matters, for someone who doesn't know the code. */
  context: Text(1_000).default(""),
  positions: z.array(StudioPosition).min(1).max(6),
});
export type StudioDispute = z.infer<typeof StudioDispute>;

/** Debate turns a run keeps. */
export const STUDIO_DEBATE_TURNS_KEPT = 400;
/** Evidence a project keeps. */
export const STUDIO_EVIDENCE_KEPT = 3_000;
/** Decided changes kept after review (pending ones always stay). */
export const STUDIO_DECIDED_CHANGES_KEPT = 200;

/** Add one call's usage to a total. */
export function addStudioUsage(a: StudioUsage, b: StudioUsage): StudioUsage {
  return {
    calls: a.calls + b.calls,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costUsd:
      a.costUsd === null && b.costUsd === null
        ? null
        : Math.round(((a.costUsd ?? 0) + (b.costUsd ?? 0)) * 1e6) / 1e6,
  };
}
