import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";

/**
 * Requirements briefs (§12.9): what a meeting, its chat, the documents and links around it, and
 * the user's own notes add up to, shaped into requirements a team can build and test against.
 *
 * A brief belongs to a project. People add sources; one read-only analyst session per brief reads
 * them with the project's code and context library and submits a structured draft. People decide
 * on every requirement and answer the open questions; approving writes the document to
 * `.codefactory/requirements/<slug>.md`. The analyst then proposes a work breakdown, which people
 * turn into GitHub or Jira issues, and the brief reports progress per requirement from them.
 */

/** Work key prefix of a brief's analyst session: `requirements:<briefId>`. */
export const REQUIREMENTS_WORK_KEY_PREFIX = "requirements:";

/** Whether a session is a brief's analyst (by its work key): its tools and prompt are its own. */
export function isBriefSession(session: { role: string; workKey: string }): boolean {
  return session.role === "agent" && session.workKey.startsWith(REQUIREMENTS_WORK_KEY_PREFIX);
}

/** Most sources a brief may hold. */
export const BRIEF_MAX_SOURCES = 40;
/** Characters of one source's text that are kept (more is cut). */
export const BRIEF_SOURCE_MAX_CHARS = 400_000;

/** A brief's file name under `.codefactory/requirements/`: lowercase words and dashes. */
export const BriefSlug = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lowercase letters, digits and single dashes");
export type BriefSlug = z.infer<typeof BriefSlug>;

/** What a source is, which tells the analyst how to read it. */
export const BriefSourceKind = z.enum([
  "transcript",
  "chat",
  "email",
  "document",
  "notes",
  "link",
  /** Read from a Jira issue by an earlier version; sources can't be added from Jira any more. */
  "jira",
]);
export type BriefSourceKind = z.infer<typeof BriefSourceKind>;

/**
 * How a source's text arrived: typed or pasted, read by the server from a public link, or from a
 * Teams meeting through the person's Microsoft sign-in, a Confluence page through the Atlassian
 * sign-in, a SharePoint file through the Microsoft sign-in ("jira": an earlier version's).
 */
export const BriefSourceOrigin = z.enum([
  "pasted",
  "fetched",
  "teams",
  "jira",
  "confluence",
  "sharepoint",
]);
export type BriefSourceOrigin = z.infer<typeof BriefSourceOrigin>;

/** A source of a brief. Its text is kept in CodeFactory's data folder, never in the project. */
export const BriefSource = z.object({
  /** `s1`, `s2`, …: what citations name. */
  id: z.string().regex(/^s\d{1,3}$/),
  kind: BriefSourceKind,
  title: z.string().min(1).max(300),
  /** Where it came from, when it has an address (a link, a Jira issue, a page pasted by hand). */
  url: z.string().max(2_000).nullable(),
  origin: BriefSourceOrigin,
  chars: z.int().nonnegative(),
  hash: z.string(),
  /** Secret-looking values masked in the stored text. */
  masked: z.int().nonnegative(),
  /** True when the text was cut at `BRIEF_SOURCE_MAX_CHARS`. */
  truncated: z.boolean(),
  addedAt: Timestamp,
});
export type BriefSource = z.infer<typeof BriefSource>;

/** Where a statement of the draft comes from: a source and the words in it. */
export const BriefCitation = z.object({
  sourceId: z.string().max(10),
  /** The source's own words, short. */
  quote: z.string().max(500).default(""),
  /** Where in the source: a timestamp, a speaker, a heading. */
  at: z.string().max(120).optional(),
});
export type BriefCitation = z.infer<typeof BriefCitation>;

const Sources = z.array(BriefCitation).max(20).default([]);
const Text = (max: number) => z.string().trim().min(1).max(max);

/** MoSCoW priority. */
export const RequirementPriority = z.enum(["must", "should", "could", "wont"]);
export type RequirementPriority = z.infer<typeof RequirementPriority>;

/** What a non-functional requirement is about. */
export const RequirementCategory = z.enum([
  "behaviour",
  "data",
  "integration",
  "security",
  "privacy",
  "compliance",
  "performance",
  "reliability",
  "accessibility",
  "usability",
  "operability",
]);
export type RequirementCategory = z.infer<typeof RequirementCategory>;

/** How the requirement relates to the code as it is: new, a change to it, or already there. */
export const RequirementFit = z.enum(["new", "change", "exists", "unknown"]);
export type RequirementFit = z.infer<typeof RequirementFit>;

/** A person's decision on a requirement. */
export const RequirementStatus = z.enum(["proposed", "accepted", "out_of_scope", "rejected"]);
export type RequirementStatus = z.infer<typeof RequirementStatus>;

/** One requirement as the analyst writes it. */
export const DraftRequirement = z.object({
  /** `R-1`, `R-2`, …: stable across rounds, so decisions and links stay on it. */
  id: z.string().regex(/^R-\d{1,3}$/),
  kind: z.enum(["functional", "non_functional"]),
  category: RequirementCategory.default("behaviour"),
  title: Text(160),
  /** One testable statement: "As a …, I want …, so that …" or "The system shall …". */
  statement: Text(2_000),
  /** Why it is needed, in the stakeholders' terms. */
  rationale: z.string().max(1_000).default(""),
  priority: RequirementPriority,
  /** Given / When / Then criteria a tester can check. */
  acceptance: z.array(Text(600)).max(15).default([]),
  /** `stated`: a source says it. `inferred`: the analyst concluded it, and a person must confirm. */
  basis: z.enum(["stated", "inferred"]),
  fit: RequirementFit.default("unknown"),
  /** Files or modules of the project it touches or that already do it. */
  codeRefs: z.array(z.string().max(300)).max(10).default([]),
  /** Scenario ids (`S-1`) it serves. */
  scenarioIds: z.array(z.string().max(10)).max(10).default([]),
  /** Requirement ids it depends on. */
  dependsOn: z.array(z.string().max(10)).max(10).default([]),
  sources: Sources,
});
export type DraftRequirement = z.infer<typeof DraftRequirement>;

/** A requirement in the brief: the analyst's words plus the person's decision. */
export const BriefRequirement = DraftRequirement.extend({
  status: RequirementStatus.default("proposed"),
  /** A person changed its text; a later draft keeps their words. */
  edited: z.boolean().default(false),
  /** A person's note to the analyst or the team. */
  comment: z.string().max(2_000).default(""),
});
export type BriefRequirement = z.infer<typeof BriefRequirement>;

/** An outcome the work should achieve, with how anyone will know it did. */
export const BriefGoal = z.object({
  id: z.string().regex(/^G-\d{1,3}$/),
  text: Text(600),
  /** A measure of success: a number, a date, an observable change. Empty when nobody said. */
  measure: z.string().max(400).default(""),
  sources: Sources,
});
export type BriefGoal = z.infer<typeof BriefGoal>;

export const BriefStakeholder = z.object({
  name: Text(120),
  role: z.string().max(200).default(""),
  /** What they need or care about. */
  interest: z.string().max(600).default(""),
  sources: Sources,
});
export type BriefStakeholder = z.infer<typeof BriefStakeholder>;

/** A situation a user is in and what happens, step by step. */
export const BriefScenario = z.object({
  id: z.string().regex(/^S-\d{1,3}$/),
  actor: Text(120),
  title: Text(200),
  narrative: Text(3_000),
  sources: Sources,
});
export type BriefScenario = z.infer<typeof BriefScenario>;

/** A question nobody answered, and who should. */
export const BriefQuestion = z.object({
  id: z.string().regex(/^Q-\d{1,3}$/),
  text: Text(800),
  /** What depends on the answer. */
  why: z.string().max(600).default(""),
  /** Who should answer, when the sources say or suggest it. */
  owner: z.string().max(120).default(""),
  requirementIds: z.array(z.string().max(10)).max(20).default([]),
  sources: Sources,
});
export type BriefQuestion = z.infer<typeof BriefQuestion>;

/** A question with a person's answer. */
export const BriefOpenQuestion = BriefQuestion.extend({
  answer: z.string().max(4_000).nullable().default(null),
  answeredAt: Timestamp.nullable().default(null),
});
export type BriefOpenQuestion = z.infer<typeof BriefOpenQuestion>;

/** Sources that disagree. */
export const BriefConflict = z.object({
  id: z.string().regex(/^C-\d{1,3}$/),
  topic: Text(300),
  positions: z
    .array(z.object({ text: Text(800), sources: Sources }))
    .min(2)
    .max(6),
  /** The analyst's suggestion; a person settles it (a question or an edit). */
  suggestion: z.string().max(800).default(""),
});
export type BriefConflict = z.infer<typeof BriefConflict>;

/** Decisions taken, assumptions made, risks, dependencies and constraints. */
export const BriefNoteKind = z.enum(["decision", "assumption", "risk", "dependency", "constraint"]);
export type BriefNoteKind = z.infer<typeof BriefNoteKind>;

export const BriefNote = z.object({
  kind: BriefNoteKind,
  text: Text(800),
  /** For a risk: what lowers it. */
  mitigation: z.string().max(600).default(""),
  sources: Sources,
});
export type BriefNote = z.infer<typeof BriefNote>;

/** The analyst's draft, as submitted (`submit_requirements_draft`). */
export const RequirementsDraftInput = z.object({
  /** Three to six sentences: what this is about and what it changes. */
  summary: Text(2_000),
  /** Who has which problem, and why it matters now. */
  problem: Text(2_000),
  goals: z.array(BriefGoal).max(15).default([]),
  stakeholders: z.array(BriefStakeholder).max(30).default([]),
  scenarios: z.array(BriefScenario).max(30).default([]),
  requirements: z.array(DraftRequirement).min(1).max(150),
  inScope: z.array(Text(400)).max(40).default([]),
  outOfScope: z
    .array(z.object({ text: Text(400), reason: z.string().max(400).default("") }))
    .max(40)
    .default([]),
  questions: z.array(BriefQuestion).max(60).default([]),
  conflicts: z.array(BriefConflict).max(30).default([]),
  notes: z.array(BriefNote).max(80).default([]),
  /** What the analyst found in the project's code that bears on the brief. */
  codeFindings: z
    .array(z.object({ path: Text(300), note: Text(600) }))
    .max(40)
    .default([]),
  glossary: z
    .array(z.object({ term: Text(80), meaning: Text(400) }))
    .max(60)
    .default([]),
});
export type RequirementsDraftInput = z.input<typeof RequirementsDraftInput>;
export type RequirementsDraftParsed = z.infer<typeof RequirementsDraftInput>;

/** The draft in the brief: the analyst's work with the people's decisions and answers. */
export const RequirementsDraft = RequirementsDraftInput.extend({
  requirements: z.array(BriefRequirement).max(150),
  questions: z.array(BriefOpenQuestion).max(60).default([]),
  /** 1 for the first draft; each submission adds one. */
  round: z.int().positive(),
  submittedAt: Timestamp,
});
export type RequirementsDraft = z.infer<typeof RequirementsDraft>;

/** A piece of work the approved requirements break into. */
export const BriefWorkItemInput = z.object({
  /** `W-1`, `W-2`, … */
  id: z.string().regex(/^W-\d{1,3}$/),
  kind: z.enum(["epic", "story", "task"]),
  title: Text(200),
  /** What to build and where, for the issue's body. */
  description: Text(6_000),
  requirementIds: z.array(z.string().max(10)).min(1).max(30),
  acceptance: z.array(Text(600)).max(15).default([]),
  /** Rough size. */
  size: z.enum(["S", "M", "L", "XL"]).default("M"),
  /** Work item ids that must land first. */
  dependsOn: z.array(z.string().max(10)).max(10).default([]),
  /** The epic (`W-…`) a story or task belongs to. */
  parentId: z.string().max(10).optional(),
});
export type BriefWorkItemInput = z.input<typeof BriefWorkItemInput>;

/** An issue a work item became. */
export const BriefIssueLink = z.object({
  target: z.enum(["github", "jira"]),
  /** `#123` on GitHub, `HL-42` in Jira. */
  key: z.string().min(1).max(60),
  url: z.string().max(2_000),
  createdAt: Timestamp,
});
export type BriefIssueLink = z.infer<typeof BriefIssueLink>;

export const BriefWorkItem = BriefWorkItemInput.extend({
  issues: z.array(BriefIssueLink).max(4).default([]),
});
export type BriefWorkItem = z.infer<typeof BriefWorkItem>;

/** The analyst's work breakdown, as submitted (`submit_work_breakdown`). */
export const WorkBreakdownInput = z.object({
  items: z.array(BriefWorkItemInput).min(1).max(80),
});
export type WorkBreakdownInput = z.input<typeof WorkBreakdownInput>;

/** When the brief's document was last written to the project. */
export const BriefApproval = z.object({
  at: Timestamp,
  /** Relative to the project: `.codefactory/requirements/<slug>.md`. */
  path: z.string(),
  /** The draft round that was approved. */
  round: z.int().positive(),
});
export type BriefApproval = z.infer<typeof BriefApproval>;

/** A requirements brief. */
export const RequirementsBrief = z.object({
  id: Id,
  projectId: Id,
  title: z.string().min(1).max(200),
  slug: BriefSlug,
  /** The analyst's provider; null until the first draft is asked for. */
  provider: ProviderId.nullable(),
  /** The analyst session; null until the first draft is asked for. */
  sessionId: Id.nullable(),
  sources: z.array(BriefSource).max(BRIEF_MAX_SOURCES),
  draft: RequirementsDraft.nullable(),
  /** Null until approved, and again after a later change waits for approval. */
  approval: BriefApproval.nullable(),
  workItems: z.array(BriefWorkItem).max(80).default([]),
  archivedAt: Timestamp.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type RequirementsBrief = z.infer<typeof RequirementsBrief>;

/** Persisted events of briefs: the whole record after every change. */
export const REQUIREMENTS_EVENT_PAYLOADS = {
  "requirements.brief.updated": z.object({ brief: RequirementsBrief }),
} as const;
