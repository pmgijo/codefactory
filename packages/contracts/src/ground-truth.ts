import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";
import { CONTEXT_FILE_MAX_BYTES, CONTEXT_SUMMARY_MAX, ContextSlug } from "./context";
import { ProjectCheck } from "./project-config";

/**
 * Ground truth (§12.8): what a project's codebase is, read from its manifests and config files
 * by code (`ProjectFacts`), the gates that follow from it (`ProposedGate`), and a Read-only
 * agent's survey, which writes context drafts a person approves. Nothing here is switched on by
 * itself: a person applies the gates and approves the drafts.
 */

/** Where a fact was read: a path relative to the repository root. */
export const FactSource = z.object({
  path: z.string().min(1).max(500),
});
export type FactSource = z.infer<typeof FactSource>;

/**
 * What the scan read: the default branch's commit (so the same commit always gives the same
 * facts, whatever is checked out), or the folder itself when it isn't a git repository.
 */
export const ScanRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("commit"), branch: z.string().min(1), sha: z.string().min(7) }),
  z.object({ kind: z.literal("folder") }),
]);
export type ScanRef = z.infer<typeof ScanRef>;

/** Languages the scan recognises, from manifests only (never by reading source files). */
export const FactLanguage = z.enum([
  "typescript",
  "javascript",
  "python",
  "go",
  "rust",
  "java",
  "kotlin",
  "ruby",
  "php",
  "dotnet",
]);
export type FactLanguage = z.infer<typeof FactLanguage>;

/** Package managers, each known from its lockfile or manifest. */
export const FactPackageManager = z.enum([
  "pnpm",
  "npm",
  "yarn",
  "bun",
  "pip",
  "poetry",
  "uv",
  "go",
  "cargo",
  "maven",
  "gradle",
  "bundler",
  "composer",
  "nuget",
]);
export type FactPackageManager = z.infer<typeof FactPackageManager>;

/** What a tool does for the project: the role a gate would give it. */
export const ToolRole = z.enum(["lint", "format", "types", "tests", "duplicates", "unused"]);
export type ToolRole = z.infer<typeof ToolRole>;

export const ProjectFacts = z.object({
  ref: ScanRef,
  languages: z.array(z.object({ name: FactLanguage, source: FactSource })),
  /** TypeScript's declared range and, when the lockfile could be read, the resolved version. */
  typescript: z
    .object({
      declared: z.string().max(100).nullable(),
      resolved: z.string().max(100).nullable(),
      source: FactSource,
    })
    .nullable(),
  /** Every lockfile found, nested ones included; `version` from `packageManager` when given. */
  packageManagers: z.array(
    z.object({
      name: FactPackageManager,
      version: z.string().max(50).nullable(),
      source: FactSource,
    }),
  ),
  /** The JavaScript workspace: its tool, its globs and the packages they match. */
  workspaces: z
    .object({
      tool: z.enum(["pnpm", "npm", "yarn", "bun"]),
      patterns: z.array(z.string().max(300)),
      packages: z.array(
        z.object({ path: z.string().max(500), name: z.string().max(214).nullable() }),
      ),
      source: FactSource,
    })
    .nullable(),
  /** `package.json` scripts; `package` is the folder (`.` for the root). */
  scripts: z.array(
    z.object({
      package: z.string().max(500),
      name: z.string().max(200),
      command: z.string().max(2000),
      source: FactSource,
    }),
  ),
  /** Linters, formatters, type checkers and test runners, from configs and dependencies. */
  tools: z.array(
    z.object({
      tool: z.string().min(1).max(100),
      role: ToolRole,
      /** Its config file, when it has one. */
      config: z.string().max(500).nullable(),
      source: FactSource,
    }),
  ),
  /** GitHub Actions workflows: each job's id, name and `run:` lines. */
  ci: z.array(
    z.object({
      workflow: z.string().max(500),
      name: z.string().max(300).nullable(),
      jobs: z.array(
        z.object({
          id: z.string().max(200),
          name: z.string().max(300).nullable(),
          runs: z.array(z.string().max(2000)),
        }),
      ),
    }),
  ),
  /** Where tests live: test runners' include globs, or the test folders the manifests name. */
  testLocations: z.array(z.object({ pattern: z.string().max(500), source: FactSource })),
  /** Lint, type, test and CI config files: the ones a change to should come to a person (§5.8). */
  toolConfigs: z.array(z.string().max(500)),
  /** What the scan left out and why, so the page never implies it saw everything. */
  limits: z.array(z.string().max(500)),
});
export type ProjectFacts = z.infer<typeof ProjectFacts>;

/**
 * A gate the scan proposes: a `ProjectCheck` with the existing gate fields, plus why it is
 * proposed and what the project would have to install first. Nothing is installed by CodeFactory.
 */
export const ProposedGate = ProjectCheck.extend({
  /** Stable for the same facts, e.g. `lint`, `types`, `eslint`. */
  id: z.string().min(1).max(50),
  /** The tool it runs, as people know it (`Oxlint`, `the project's tests`). */
  tool: z.string().min(1).max(100),
  reason: z.string().max(600),
  /** Development dependencies the command needs that the project doesn't have yet. */
  needsInstall: z.array(z.string().max(214)),
  sources: z.array(z.string().max(500)),
});
export type ProposedGate = z.infer<typeof ProposedGate>;

/** A row of the preset left out, with the reason shown to the person. */
export const OmittedGate = z.object({
  id: z.string().min(1).max(50),
  tool: z.string().min(1).max(100),
  reason: z.string().max(600),
});
export type OmittedGate = z.infer<typeof OmittedGate>;

/** A path a change to should come to a person: a tool config the builder could weaken (§5.8). */
export const ProposedProtectedPath = z.object({
  glob: z.string().min(1).max(500),
  reason: z.string().max(300),
});
export type ProposedProtectedPath = z.infer<typeof ProposedProtectedPath>;

export const GateProposal = z.object({
  gates: z.array(ProposedGate),
  omitted: z.array(OmittedGate),
  protectedPaths: z.array(ProposedProtectedPath),
});
export type GateProposal = z.infer<typeof GateProposal>;

/** One line of what changed between two scans. */
export const FactChange = z.object({
  kind: z.enum(["added", "removed", "changed"]),
  /** The fact, as the page labels it (`TypeScript`, `Script test`). */
  fact: z.string().max(600),
  before: z.string().max(2000).nullable(),
  after: z.string().max(2000).nullable(),
});
export type FactChange = z.infer<typeof FactChange>;

export const FactsChange = z.object({
  at: Timestamp,
  /** The commits compared; null for a folder. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  changes: z.array(FactChange).max(200),
});
export type FactsChange = z.infer<typeof FactsChange>;

/** The documents the surveyor writes, each a context draft of its own. */
export const SurveyDraftKind = z.enum(["architecture", "conventions", "how_to_run", "unknowns"]);
export type SurveyDraftKind = z.infer<typeof SurveyDraftKind>;

/** Each survey document's slug in the drafts folder and, once approved, in the library. */
export const SURVEY_DRAFT_SLUGS: Record<SurveyDraftKind, string> = {
  architecture: "ground-truth/architecture",
  conventions: "ground-truth/conventions",
  how_to_run: "ground-truth/how-to-run",
  unknowns: "ground-truth/unknowns",
};

/** How often a survey document should be checked against the code (`reviewEveryDays`). */
export const SURVEY_REVIEW_EVERY_DAYS = 90;

/** `ground-truth:<projectId>:<surveyId>`: the surveyor's work key, stable across a restart. */
export const GROUND_TRUTH_WORK_KEY_PREFIX = "ground-truth:";

export const SurveyStatus = z.enum(["running", "done", "failed", "stopped"]);
export type SurveyStatus = z.infer<typeof SurveyStatus>;

/** The agent survey of a project: one Read-only session. */
export const GroundTruthSurvey = z.object({
  id: Id,
  sessionId: Id.nullable(),
  provider: ProviderId,
  status: SurveyStatus,
  /** What started it: the first switch to a factory mode, or a person's **Survey the project**. */
  trigger: z.enum(["mode_switch", "button"]),
  /** The drafts it submitted, by kind; a later submission of a kind replaces the earlier. */
  drafts: z.array(z.object({ kind: SurveyDraftKind, slug: ContextSlug })),
  /** Times the session was asked again after a turn ended without finishing. */
  reminders: z.int().min(0),
  error: z.string().max(2000).nullable(),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable(),
});
export type GroundTruthSurvey = z.infer<typeof GroundTruthSurvey>;

/** A project's ground truth (§12.8): the last scan, its proposal, what changed, the survey. */
export const GroundTruth = z.object({
  projectId: Id,
  facts: ProjectFacts.nullable(),
  /** The proposal for these facts (`proposeGates`). */
  proposal: GateProposal,
  /** A hash of what the scan read; a re-scan compares it. */
  fingerprint: z.string().nullable(),
  scannedAt: Timestamp.nullable(),
  /** Why the last scan failed; its facts, if any, are the scan before. */
  scanError: z.string().max(2000).nullable(),
  /** What the last scan that changed something changed; null after the first. */
  changes: FactsChange.nullable(),
  survey: GroundTruthSurvey.nullable(),
  /** What a person applied, and when. */
  applied: z.object({
    gates: z.object({ at: Timestamp, commands: z.array(z.string()) }).nullable(),
    protectedPaths: z.object({ at: Timestamp, globs: z.array(z.string()) }).nullable(),
  }),
  updatedAt: Timestamp,
});
export type GroundTruth = z.infer<typeof GroundTruth>;

/** A project's empty ground truth, before any scan. */
export function emptyGroundTruth(projectId: string, at: string): GroundTruth {
  return {
    projectId,
    facts: null,
    proposal: { gates: [], omitted: [], protectedPaths: [] },
    fingerprint: null,
    scannedAt: null,
    scanError: null,
    changes: null,
    survey: null,
    applied: { gates: null, protectedPaths: null },
    updatedAt: at,
  };
}

export const GROUND_TRUTH_EVENT_PAYLOADS = {
  "ground_truth.updated": z.object({ groundTruth: GroundTruth }),
} as const;

/** `GET /api/projects/:id/ground-truth`. */
export const GroundTruthResponse = z.object({
  groundTruth: GroundTruth,
  /** The survey's drafts that still wait in the drafts folder for a person. */
  waitingDrafts: z.array(ContextSlug),
  /** The project's checks as `.codefactory/project.json` has them now, by command. */
  currentChecks: z.array(z.string()),
  /** The project's protected paths now (factory settings). */
  currentProtectedPaths: z.array(z.string()),
});
export type GroundTruthResponse = z.infer<typeof GroundTruthResponse>;

/** `POST .../ground-truth/apply`: write the chosen gates into `.codefactory/project.json`. */
export const ApplyGatesRequest = z.object({
  gateIds: z.array(z.string().min(1).max(50)).min(1).max(20),
});
export type ApplyGatesRequest = z.infer<typeof ApplyGatesRequest>;

export const ApplyGatesResponse = z.object({
  added: z.array(ProjectCheck),
  /** Chosen gates not written, with why (already there, over the limit). */
  skipped: z.array(z.object({ command: z.string(), reason: z.string() })),
  /** The file written, relative to the project. */
  file: z.string(),
});
export type ApplyGatesResponse = z.infer<typeof ApplyGatesResponse>;

/** `POST .../ground-truth/protected-paths`: add globs to the project's protected paths. */
export const ApplyProtectedPathsRequest = z.object({
  globs: z.array(z.string().trim().min(1).max(500)).min(1).max(50),
});
export type ApplyProtectedPathsRequest = z.infer<typeof ApplyProtectedPathsRequest>;

/** `POST .../ground-truth/survey`: scan again and start a survey. */
export const StartSurveyRequest = z.object({
  provider: ProviderId.optional(),
});
export type StartSurveyRequest = z.infer<typeof StartSurveyRequest>;

/** What the surveyor hands in for one document (`ground_truth_submit_draft`). */
export const SurveyDraftSubmission = z.object({
  kind: SurveyDraftKind.describe(
    "Which document: architecture, conventions, how_to_run or unknowns.",
  ),
  title: z.string().trim().min(1).max(200),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(CONTEXT_SUMMARY_MAX)
    .describe("One or two sentences an engineer must know, what a brief would carry."),
  keywords: z
    .array(z.string().trim().min(1).max(80))
    .min(1)
    .max(20)
    .describe("Words that appear in a task this document applies to."),
  sources: z
    .array(z.string().trim().min(1).max(500))
    .min(1)
    .max(40)
    .describe("The repository files this document was written from, as relative paths."),
  body: z.string().min(1).max(CONTEXT_FILE_MAX_BYTES).describe("The document, in Markdown."),
});
export type SurveyDraftSubmission = z.infer<typeof SurveyDraftSubmission>;
