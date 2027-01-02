import { z } from "zod";
import { Id, Timestamp } from "./common";
import { BriefSourceKind, BriefSourceOrigin } from "./requirements";
import { StudioArea, StudioAreaWork, StudioOutline } from "./studio-areas";
import { StudioCurrentApp, StudioStart } from "./studio-current-app";
import {
  STUDIO_ASKS_KEPT,
  STUDIO_EVIDENCE_KEPT,
  StudioAppProfile,
  StudioAsk,
  StudioCodebase,
  StudioConflictSide,
  StudioDebateTurn,
  StudioDecision,
  StudioDispute,
  StudioEvidence,
  StudioEvidenceRead,
  StudioPosition,
  StudioRisk,
  StudioUsage,
} from "./studio-evidence";
import { StudioFocus, StudioScope, StudioScopeTagging } from "./studio-focus";
import { StudioHomeCheck } from "./studio-home-check";
import {
  StudioLegacyCheck,
  StudioLegacyMatch,
  StudioLegacyScan,
  StudioParity,
  StudioParityItem,
} from "./studio-legacy";
import { StudioClause, StudioSignal } from "./studio-signals";
import { StudioVision } from "./studio-vision";

/**
 * Product Studio (`docs/product-studio.md`): the product loop in front of the factory. A project's
 * vision, the sources it reads, its scans and the backlog they produce (domain > capability >
 * epic > story), and the hand-off of accepted stories to the factory. Off unless the server runs
 * with `CODEFACTORY_PRODUCT_STUDIO=1`; one document per project, written whole after each change.
 */

/** The environment variable that switches Product Studio on (`1`); anything else leaves it off. */
export const PRODUCT_STUDIO_ENV = "CODEFACTORY_PRODUCT_STUDIO";

/** Features the server switched on, for the UI to show or hide (`Snapshot.features`). */
export const ServerFeatures = z.object({
  productStudio: z.boolean().default(false),
});
export type ServerFeatures = z.infer<typeof ServerFeatures>;

const Text = (max: number) => z.string().trim().max(max);

/**
 * One goal of the project's vision file (`.codefactory/VISION.md`, §10.1), numbered `g1`, `g2`, …
 * in the order of its Goals section. Read from the file every time; a scan's gaps name them.
 */
export const StudioGoal = z.object({
  id: Id,
  title: Text(1_000).min(1),
});
export type StudioGoal = z.infer<typeof StudioGoal>;

/**
 * Something a scan reads beside the code. `file` and `folder` are paths inside the project's
 * folder (Markdown, text, docs); `note` is text pasted in, such as a policy clause or an SOP;
 * `read` was read in the way Requirements reads its sources (§12.9): a meeting transcript, chat,
 * email or document (pasted or from a file), a public link, or a Teams meeting or chat. A read
 * source's text is kept in Code Factory's data folder, never in the project or the record.
 * `legacy` is the folder of an old app's code (inside the project or another folder on this
 * computer), scanned module by module into features, business rules and contracts
 * (`studio-legacy.ts`). `site` is the current app's live website, read page by page into a
 * checklist (`studio-current-app.ts`).
 */
export const StudioSourceKind = z.enum(["file", "folder", "note", "read", "legacy", "site"]);
export type StudioSourceKind = z.infer<typeof StudioSourceKind>;

/**
 * What a source is for: what people need, rules to follow, a style to follow, or background. Only
 * needs and rules can point at a gap.
 */
export const StudioSourceUse = z.enum(["needs", "rules", "style", "background"]);
export type StudioSourceUse = z.infer<typeof StudioSourceUse>;

/** What the person says a source is for, and how to use it in their own words. */
export const StudioSourcePurpose = z.object({
  use: StudioSourceUse.default("needs"),
  useNote: z.string().trim().max(500).default(""),
});
export type StudioSourcePurpose = z.infer<typeof StudioSourcePurpose>;

export const StudioSource = z.object({
  id: Id,
  kind: StudioSourceKind,
  title: Text(300).min(1),
  /** What it is for (see `StudioSourceUse`), and the person's note on how to use it. */
  ...StudioSourcePurpose.shape,
  /** The path, relative to the project folder; empty for a note or a read source. */
  path: Text(1_000).default(""),
  /** The note's text; empty for the others. */
  text: Text(40_000).default(""),
  /** A read source: what it is (transcript, chat, email, document, notes, link). */
  readKind: BriefSourceKind.nullable().default(null),
  /** A read source: typed or pasted, fetched from a public link, or read from Teams. */
  origin: BriefSourceOrigin.nullable().default(null),
  /** A read source's link or meeting, for the person to find it again. */
  url: z.string().nullable().default(null),
  /** A read source: characters kept (after masking), and whether it was cut short. */
  chars: z.int().nonnegative().default(0),
  truncated: z.boolean().default(false),
  /** Its clauses as last read, for the policy watcher; empty when it has none worth watching. */
  clauses: z.array(StudioClause).max(2_000).default([]),
  /** When the watcher last read it again. */
  checkedAt: Timestamp.nullable().default(null),
  /** How its evidence was last read (`studio-evidence.ts`); null until it is read. */
  evidence: StudioEvidenceRead.nullable().default(null),
  addedAt: Timestamp,
});
export type StudioSource = z.infer<typeof StudioSource>;

/** One scan: running, or what it found (or why it failed). */
export const StudioScan = z.object({
  id: Id,
  status: z.enum(["running", "done", "failed"]),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable().default(null),
  /** Short lines on what was read, for the Scans list. */
  read: z.array(z.string()).default([]),
  summary: z.string().default(""),
  error: z.string().nullable().default(null),
  /** While running: what the scan is doing now, such as asking the agent; null once it ends. */
  step: z.string().nullable().default(null),
  counts: z
    .object({
      domains: z.int().nonnegative(),
      capabilities: z.int().nonnegative(),
      epics: z.int().nonnegative(),
      stories: z.int().nonnegative(),
    })
    .nullable()
    .default(null),
  /** While breaking capabilities down: how many are done of how many. */
  progress: z
    .object({ done: z.int().nonnegative(), total: z.int().nonnegative() })
    .nullable()
    .default(null),
  /** The panel's debate, turn by turn, kept as the run's history. */
  debate: z.array(StudioDebateTurn).default([]),
  /** Tokens and cost of every agent call in the run. */
  usage: StudioUsage.default({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null }),
  /** Changes it proposed for review (0 when it filled an empty map directly). */
  changes: z.int().nonnegative().default(0),
  focus: z.string().default(""),
  /** The area or app it covered (`studio-areas.ts`); null for the whole product. */
  areaId: z.string().nullable().default(null),
  /**
   * Who the product's users are, as the panel read them from the vision, the sources and the code
   * (roles such as "maintainer"), so the specialists judge for this product and no other. Empty
   * when nothing named them; null for runs from before the panel recorded them.
   */
  users: z.array(z.string().min(1).max(200)).max(12).nullable().default(null),
  /**
   * Changes the run left out of Review because they add nothing to the product (wording,
   * renames, bookkeeping), each with why, so the person can see what was dropped if they ask.
   */
  leftOut: z
    .array(z.object({ title: z.string().min(1).max(400), why: z.string().max(400).default("") }))
    .max(500)
    .default([]),
  /**
   * How the run's changes narrowed: how many the panel proposed after its debate, and how many
   * passed the value check into Review. Null for runs from before it was counted.
   */
  funnel: z
    .object({ proposed: z.int().nonnegative(), kept: z.int().nonnegative() })
    .nullable()
    .default(null),
  /** When the current step started, for its running time; a count moving on doesn't restart it. */
  stepAt: Timestamp.nullable().default(null),
  /**
   * What the run finished so far: the settled map, as each breakdown lands in it. A run that
   * stopped (cancelled, failed, or the server restarted) resumes from here.
   */
  checkpoint: z
    .object({
      proposed: z.array(z.lazy(() => StudioDomain)),
      /** Capabilities to check against the code, and those checked (first stage). */
      checks: z.array(z.string()).default([]),
      checked: z.array(z.string()).default([]),
      /** Capabilities still to break down, and those done (second stage, set once all are checked). */
      targets: z.array(z.string()).default([]),
      planned: z.boolean().default(false),
      /** Gaps the code check couldn't confirm: they never become work. */
      unsure: z.array(z.string()).default([]),
      done: z.array(z.string()).default([]),
      /** Debate turn ids by capability id, and the map's under `map`. */
      turns: z.record(z.string(), z.array(z.string())).default({}),
      merges: z.record(z.string(), z.array(z.string())).default({}),
      conflicts: z
        .array(
          z.object({
            capabilityId: z.string().nullable().default(null),
            title: Text(400).min(1),
            sides: z.array(StudioConflictSide).max(6),
          }),
        )
        .default([]),
      summary: z.string().default(""),
      /** Questions the panel couldn't settle, by what was debated. */
      disputes: z
        .array(
          StudioDispute.extend({
            about: Text(300).default(""),
            capabilityId: z.string().nullable().default(null),
            turns: z.array(z.string()).default([]),
          }),
        )
        .default([]),
    })
    .nullable()
    .default(null),
});
export type StudioScan = z.infer<typeof StudioScan>;

/**
 * A story's life: proposed by a scan, then accepted or rejected by the person; `handed` once an
 * issue was raised for the factory. Where the factory got to (PR open, merged) is read live from
 * GitHub, not stored (`StudioStoryProgress`).
 */
export const StudioStoryStatus = z.enum(["proposed", "accepted", "rejected", "handed"]);
export type StudioStoryStatus = z.infer<typeof StudioStoryStatus>;

export const StudioStory = z.object({
  id: Id,
  title: Text(300).min(1),
  summary: Text(4_000).default(""),
  acceptanceCriteria: z.array(Text(1_000).min(1)).max(30).default([]),
  status: StudioStoryStatus.default("proposed"),
  /** The issue raised for the factory, once handed. */
  issue: z.object({ number: z.int().positive(), url: z.string() }).nullable().default(null),
  handedAt: Timestamp.nullable().default(null),
  /** The Jira story raised beside the issue, when the project is linked to Jira. */
  jira: z.object({ key: z.string(), url: z.string() }).nullable().default(null),
  /** Added from a brainstorm: kept by later scans even while still proposed. */
  fromBrainstorm: z.boolean().default(false),
  /** Evidence ids it rests on. */
  evidence: z.array(z.string()).max(40).default([]),
  /** The factory work item it was handed to, once handed. */
  factoryItemId: z.string().nullable().default(null),
  /** A bug: something the app does, but differently from the old app it replaces. */
  kind: z.enum(["story", "bug"]).default("story"),
});
export type StudioStory = z.infer<typeof StudioStory>;

/**
 * Where an epic comes from: a vision goal, a source (a policy clause, an SOP), the code, or a
 * brainstorm on its capability (`label` is the question asked).
 */
export const StudioEpicSource = z.object({
  kind: z.enum(["goal", "source", "code", "brainstorm", "signal"]),
  /** The goal's or source's id, when there is one. */
  ref: z.string().nullable().default(null),
  /** What to show, such as "Credit policy 4.2.1" or the goal's title. */
  label: Text(300).default(""),
});
export type StudioEpicSource = z.infer<typeof StudioEpicSource>;

/**
 * Studio's specialists (`docs/product-studio.md`): each reviews an epic from one angle. The
 * product strategist runs Brainstorm; these four review what it and the scans propose.
 */
export const StudioSpecialist = z.enum(["experience", "policy", "codebase", "users"]);
export type StudioSpecialist = z.infer<typeof StudioSpecialist>;

/** One specialist's view of an epic: agrees, has a concern, or objects, and why. */
export const StudioSpecialistNote = z.object({
  specialist: StudioSpecialist,
  verdict: z.enum(["agree", "concern", "object"]),
  line: Text(500).min(1),
  points: z.array(Text(1_000).min(1)).max(8).default([]),
});
export type StudioSpecialistNote = z.infer<typeof StudioSpecialistNote>;

/** The specialists' review of an epic; a specialist that couldn't answer is listed in `missing`. */
export const StudioReview = z.object({
  status: z.enum(["reviewing", "done", "failed"]),
  startedAt: Timestamp,
  notes: z.array(StudioSpecialistNote).default([]),
  missing: z.array(StudioSpecialist).default([]),
  error: z.string().nullable().default(null),
});
export type StudioReview = z.infer<typeof StudioReview>;

export const StudioEpic = z.object({
  id: Id,
  title: Text(300).min(1),
  summary: Text(4_000).default(""),
  source: StudioEpicSource.default({ kind: "code", ref: null, label: "" }),
  stories: z.array(StudioStory).default([]),
  /** The Jira epic its handed stories sit under, when the project is linked to Jira. */
  jira: z.object({ key: z.string(), url: z.string() }).nullable().default(null),
  /** The specialists' latest review, when asked for. */
  review: StudioReview.nullable().default(null),
  /** What the synthesis panel agreed on for it. */
  decision: StudioDecision.nullable().default(null),
});
export type StudioEpic = z.infer<typeof StudioEpic>;

/** How far the code already does a capability, as the scan judged it. */
export const StudioCapabilityState = z.enum(["built", "partial", "missing"]);
export type StudioCapabilityState = z.infer<typeof StudioCapabilityState>;

/** A gap: what the missing part holds back, and how much (`high` first in lists). */
export const StudioGap = z.object({
  impact: z.enum(["high", "medium", "low"]),
  line: Text(1_000).min(1),
  /** The goal it holds back, when one. */
  goalId: z.string().nullable().default(null),
});
export type StudioGap = z.infer<typeof StudioGap>;

/**
 * The agent's check of a capability the code calls built, against what the vision asks of it:
 * `meets` keeps it built, `short` turns it partly built with `why` as its gap, and `unsure` keeps
 * it built with `why` saying what the files don't settle. `basis` is a
 * fingerprint of the evidence and the vision it was judged on, so a change to either checks again.
 */
export const StudioBuiltCheck = z.object({
  verdict: z.enum(["meets", "short", "unsure"]),
  why: Text(1_000).default(""),
  basis: z.string().max(64),
  at: Timestamp,
});
export type StudioBuiltCheck = z.infer<typeof StudioBuiltCheck>;

/** What the person said of a built capability: it is, it isn't, or trust the agent's check. */
export const StudioBuiltAnswer = z.enum(["yes", "no", "trusted"]);
export type StudioBuiltAnswer = z.infer<typeof StudioBuiltAnswer>;

export const StudioCapability = z.object({
  id: Id,
  name: Text(200).min(1),
  summary: Text(2_000).default(""),
  state: StudioCapabilityState.default("missing"),
  gap: StudioGap.nullable().default(null),
  /** What the vision asks of it, in one line: what "built" is judged against. Empty until checked. */
  target: Text(1_000).default(""),
  /** The agent's check of the code against `target`; null until a built capability is checked. */
  builtCheck: StudioBuiltCheck.nullable().default(null),
  /** The person's word on "built"; null until they give it. */
  confirmed: StudioBuiltAnswer.nullable().default(null),
  /**
   * The person's word that the old app has nothing like it: new in this app by design, so it is
   * no parity gap and counts in no parity share.
   */
  newInApp: z.boolean().default(false),
  /** The product and journey it serves (`studio-focus.ts`); null until tagged. */
  scope: StudioScope.nullable().default(null),
  epics: z.array(StudioEpic).default([]),
  /** What the synthesis panel agreed on for it, and where they disagreed. */
  decision: StudioDecision.nullable().default(null),
  /** Evidence ids that back it. */
  evidence: z.array(z.string()).max(200).default([]),
});
export type StudioCapability = z.infer<typeof StudioCapability>;

export const StudioDomain = z.object({
  id: Id,
  name: Text(200).min(1),
  summary: Text(2_000).default(""),
  capabilities: z.array(StudioCapability).default([]),
});
export type StudioDomain = z.infer<typeof StudioDomain>;

export const StudioChangeOp = z.enum([
  "add-capability",
  "edit-capability",
  "merge-capabilities",
  "add-epic",
  "add-story",
  "edit-story",
  /** A difference from the old app, as a bug story to fix. */
  "add-bug",
  "conflict",
  /** A question the panel couldn't settle, for the person to decide. */
  "dispute",
]);
export type StudioChangeOp = z.infer<typeof StudioChangeOp>;

/**
 * One change a synthesis proposes to the map, waiting on the person's accept or reject. Nothing on
 * the map changes until they accept; an item they decided on is only ever proposed an edit.
 */
export const StudioChange = z.object({
  id: Id,
  runId: z.string(),
  op: StudioChangeOp,
  /** The domain it lands in, by name. */
  domain: Text(200).default(""),
  capabilityId: z.string().nullable().default(null),
  epicId: z.string().nullable().default(null),
  storyId: z.string().nullable().default(null),
  /** One line on the change, such as "Add capability Site visit booking". */
  title: Text(400).min(1),
  /** What it was and what it becomes, for an edit. */
  before: Text(4_000).nullable().default(null),
  after: Text(4_000).nullable().default(null),
  why: Text(2_000).default(""),
  /** What gets added: a whole capability, epic or story. */
  capability: StudioCapability.nullable().default(null),
  epic: StudioEpic.nullable().default(null),
  story: StudioStory.nullable().default(null),
  /** For an edit to a capability: the fields that change. */
  fields: z
    .object({
      name: Text(200).optional(),
      summary: Text(2_000).optional(),
      state: StudioCapabilityState.optional(),
      gap: StudioGap.nullable().optional(),
    })
    .nullable()
    .default(null),
  /** For a merge: the capabilities folded into `capabilityId`. */
  mergeIds: z.array(z.string()).default([]),
  /** For a conflict: what each source says. */
  sides: z.array(StudioConflictSide).max(6).default([]),
  /** For a dispute: each specialist's position. */
  positions: z.array(StudioPosition).max(6).default([]),
  /** For a dispute: what a wrong answer would put at risk. */
  risk: StudioRisk.nullable().default(null),
  evidence: z.array(z.string()).max(40).default([]),
  /** The debate turns behind it. */
  debate: z.array(z.string()).max(12).default([]),
  status: z.enum(["pending", "accepted", "rejected"]).default("pending"),
  /** For a conflict the person settled: what they went with. */
  resolution: Text(1_000).nullable().default(null),
  /** The person edited what it becomes; `original` keeps what the panel proposed. */
  edited: z.boolean().default(false),
  original: z
    .object({ title: Text(400), after: Text(4_000).nullable() })
    .nullable()
    .default(null),
  /**
   * The person asked for changes: their note, and the panel's rework of this one change from it
   * (running, done, or failed with why).
   */
  rework: z
    .object({
      note: Text(2_000).min(1),
      status: z.enum(["running", "done", "failed"]),
      error: Text(1_000).nullable().default(null),
      at: Timestamp,
    })
    .nullable()
    .default(null),
  /** What the person asked about it, to understand it before deciding. */
  asks: z.array(StudioAsk).max(STUDIO_ASKS_KEPT).default([]),
  /** For a bug: the parity point it comes from, with both sides. */
  parity: StudioParityItem.nullable().default(null),
  /** The points of the comparison with the old app it settles, so none is raised again. */
  settles: z.array(z.string().max(200)).max(1_000).default([]),
  /** How much it gives the product's users, 5 the most; null when it wasn't judged. */
  value: z.int().min(1).max(5).nullable().default(null),
});
export type StudioChange = z.infer<typeof StudioChange>;

/** An idea from a brainstorm, shaped as a story the person can add to the backlog. */
export const StudioBrainstormIdea = z.object({
  title: Text(300).min(1),
  summary: Text(4_000).default(""),
  acceptanceCriteria: z.array(Text(1_000).min(1)).max(12).default([]),
  /** Set once the person added it to the backlog. */
  storyId: z.string().nullable().default(null),
});
export type StudioBrainstormIdea = z.infer<typeof StudioBrainstormIdea>;

/** One question to the agent and its answer: thoughts, then ideas as stories. */
export const StudioBrainstormRound = z.object({
  id: Id,
  question: Text(2_000).min(1),
  status: z.enum(["thinking", "done", "failed"]),
  /** The agent's thoughts, in a few short paragraphs or bullets. */
  answer: z.string().max(8_000).default(""),
  /** For a capability: the epic its ideas go under when added. */
  epicTitle: Text(300).default(""),
  ideas: z.array(StudioBrainstormIdea).max(12).default([]),
  error: z.string().nullable().default(null),
  askedAt: Timestamp,
});
export type StudioBrainstormRound = z.infer<typeof StudioBrainstormRound>;

/**
 * A brainstorm on one capability or epic: rounds of questions to the agent, each answered with
 * thoughts and ideas the person can add as proposed stories (under the epic, or for a
 * capability under a new epic). Earlier rounds go with each new question.
 */
export const StudioBrainstorm = z.object({
  target: z.object({ kind: z.enum(["capability", "epic"]), id: Id }),
  rounds: z.array(StudioBrainstormRound).default([]),
});
export type StudioBrainstorm = z.infer<typeof StudioBrainstorm>;

/** Rounds one brainstorm keeps (the oldest go first). */
export const STUDIO_BRAINSTORM_ROUNDS_KEPT = 12;

/** A project's whole Product Studio record (one row, `studio.doc.updated` after each change). */
/**
 * The compare getting ready before its first capability: the old rules sorted by what they are
 * about, a batch of them per agent call. Set when a compare starts, updated as each batch is
 * answered and saved, and null again once sorting ends, fails or is stopped.
 */
export const StudioParityPrep = z.object({
  step: z.literal("tagging"),
  /** Batches answered and saved. */
  done: z.int().nonnegative(),
  /** Batches to ask in all; 0 when nothing is left to sort. */
  total: z.int().nonnegative(),
  startedAt: Timestamp,
});
export type StudioParityPrep = z.infer<typeof StudioParityPrep>;

/**
 * How much of a long Studio job runs at once, set on its widget: `lanes` pieces side by side
 * (capabilities for the compare, parts of the code for a code read, capabilities broken down for
 * Plan), and, when `providers` is set, which agent providers its calls are spread over, each up to
 * its own number at once. Without `providers` the calls go where the settings send them, as
 * before. A provider at a usage limit or budget hands its share to the other until the failover
 * checks find it back. Models always come from the settings.
 */
export const STUDIO_JOB_LANES = { min: 1, max: 10 } as const;
export const STUDIO_JOB_CALLS = { min: 1, max: 10 } as const;
/** The providers a job can spread its calls over, as the runner names them. */
export const STUDIO_JOB_PROVIDERS = ["claude", "copilot"] as const;
const ProviderDial = z.object({
  on: z.boolean(),
  calls: z.number().int().min(STUDIO_JOB_CALLS.min).max(STUDIO_JOB_CALLS.max),
});
export const StudioJobProviders = z.object({ claude: ProviderDial, copilot: ProviderDial });
export type StudioJobProviders = z.infer<typeof StudioJobProviders>;
export const StudioJobDial = z.object({
  lanes: z.number().int().min(STUDIO_JOB_LANES.min).max(STUDIO_JOB_LANES.max),
  providers: StudioJobProviders.nullable(),
});
export type StudioJobDial = z.infer<typeof StudioJobDial>;
/** The jobs with a widget: the compare, the two code reads, and Plan's breakdown. */
export const STUDIO_DIAL_JOBS = ["compare", "readNew", "readOld", "plan"] as const;
export const StudioDialJob = z.enum(STUDIO_DIAL_JOBS);
export type StudioDialJob = z.infer<typeof StudioDialJob>;
/** Each job's dial as it was before the widget, except the compare, spread over both. */
export const STUDIO_DIAL_DEFAULTS: Record<StudioDialJob, StudioJobDial> = {
  compare: {
    lanes: 6,
    providers: { claude: { on: true, calls: 6 }, copilot: { on: true, calls: 6 } },
  },
  readNew: { lanes: 3, providers: null },
  readOld: { lanes: 3, providers: null },
  plan: { lanes: 3, providers: null },
};
const dialOf = (job: StudioDialJob) =>
  StudioJobDial.catch(STUDIO_DIAL_DEFAULTS[job]).default(STUDIO_DIAL_DEFAULTS[job]);
export const StudioDials = z.object({
  compare: dialOf("compare"),
  readNew: dialOf("readNew"),
  readOld: dialOf("readOld"),
  plan: dialOf("plan"),
});
export type StudioDials = z.infer<typeof StudioDials>;
/** Body of `PUT /api/projects/:id/studio/dials/:job`. */
export const SetStudioJobDialRequest = StudioJobDial;
export type SetStudioJobDialRequest = StudioJobDial;

export const StudioDoc = z.object({
  projectId: Id,
  /**
   * The map as last written to or read from the repository (`.codefactory/studio/map/`), as a
   * fingerprint: a map file that differs from it was changed elsewhere (a pull) and is read in.
   */
  mapSync: z
    .object({ hash: z.string().max(64), at: Timestamp })
    .nullable()
    .default(null),
  vision: StudioVision.default({ draft: null, talk: null, check: null, previous: null }),
  sources: z.array(StudioSource).default([]),
  /** Newest first, at most `STUDIO_SCANS_KEPT`. */
  scans: z.array(StudioScan).default([]),
  domains: z.array(StudioDomain).default([]),
  brainstorms: z.array(StudioBrainstorm).default([]),
  /** What the project is, as the person said; null until they do. */
  start: StudioStart.nullable().default(null),
  /** The current app's website and the modernisation checklist; null without one. */
  currentApp: StudioCurrentApp.nullable().default(null),
  /** Scans of the legacy source's modules, newest first per module (the inventory is in files). */
  legacyScans: z.array(StudioLegacyScan).default([]),
  /** Matching the old app to the new one, once both are read; null until it first runs. */
  legacyMatch: StudioLegacyMatch.nullable().default(null),
  /** Read again checking which old-app modules changed; null until it first runs. */
  legacyCheck: StudioLegacyCheck.nullable().default(null),
  /** The focus, such as "Home loan top-up": what is outside it goes faint and isn't planned. */
  focus: StudioFocus.nullable().default(null),
  /** Tagging both apps with product and journey, after matching; null until it first runs. */
  scopeTagging: StudioScopeTagging.nullable().default(null),
  /** When the person chose to keep the agents' product and journey tags as they are. */
  tagGuessesKept: Timestamp.nullable().default(null),
  /** The agents' home check of old features without a home; null until it first runs. */
  homeCheck: StudioHomeCheck.nullable().default(null),
  /** What the compare prepares before its first capability; null when nothing is prepared. */
  parityPrep: StudioParityPrep.nullable().default(null),
  /** How much of each long job runs at once, and over which providers: each job's widget. */
  dials: StudioDials.catch(StudioDials.parse({})).default(StudioDials.parse({})),
  /** The parity check of each capability against the old app, one per capability. */
  parity: z.array(StudioParity).max(5_000).default([]),
  /** Systems the old app calls that change too, so calls to them needn't stay the same. */
  changedSystems: z.array(z.string().min(1).max(300)).max(1_000).default([]),
  /** Systems the old app calls that the new app won't call at all, so calls to them aren't missed. */
  droppedSystems: z.array(z.string().min(1).max(300)).max(5_000).default([]),
  /** Systems the person said must keep getting exactly today's calls (the default, said out loud). */
  sameSystems: z.array(z.string().min(1).max(300)).max(5_000).default([]),
  /** Systems marked no longer called that the new app's code still seems to call, with where. */
  droppedCalled: z
    .array(
      z.object({ system: z.string().min(1).max(300), at: z.array(z.string().max(400)).max(5) }),
    )
    .max(5_000)
    .default([]),
  /** The areas and apps the product can be worked through by, one at a time. */
  areas: z.array(StudioArea).max(1_000).default([]),
  /** The outline of both sides the areas were found from; null until they are looked for. */
  outline: StudioOutline.nullable().default(null),
  /** How far the work on each area has got, latest first. */
  areaWork: z.array(StudioAreaWork).max(1_000).default([]),
  /** Change signals, newest first (`studio-signals.ts`). */
  signals: z.array(StudioSignal).default([]),
  /** The evidence layer: claims read from the sources and the code (`studio-evidence.ts`). */
  evidence: z.array(StudioEvidence).default([]),
  /** How the code's evidence was last read; null until it is. */
  codeEvidence: StudioEvidenceRead.nullable().default(null),
  /** Each app of the repository as an agent profiled it (`studio-evidence.ts`). */
  appProfiles: z.array(StudioAppProfile).default([]),
  /** The codebase step's last run, with the as-is map; null until it first runs. */
  codebase: StudioCodebase.nullable().default(null),
  /**
   * Findings (evidence) the person dismissed, by id: synthesis leaves them out and reading the
   * source again doesn't bring them back, since an unchanged claim keeps its id.
   */
  dismissed: z.array(z.string().min(1)).max(STUDIO_EVIDENCE_KEPT).default([]),
  /** Changes syntheses proposed: pending ones first to review, then the decided ones. */
  changes: z.array(StudioChange).default([]),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type StudioDoc = z.infer<typeof StudioDoc>;

/** Scans kept in the history. */
export const STUDIO_SCANS_KEPT = 20;

/** Persisted events of Product Studio: the whole record after every change. */
export const STUDIO_EVENT_PAYLOADS = {
  "studio.doc.updated": z.object({ doc: StudioDoc }),
} as const;
