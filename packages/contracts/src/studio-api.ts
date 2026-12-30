import { z } from "zod";
import { Id } from "./common";
import { AddBriefSourceRequest } from "./requirements-api";
import {
  StudioBuiltAnswer,
  StudioDoc,
  StudioGoal,
  StudioSourceKind,
  StudioSourcePurpose,
} from "./studio";
import { STUDIO_NO_USAGE, StudioUsage } from "./studio-evidence";
import { StudioLegacyView } from "./studio-legacy";

/**
 * `/api/projects/:id/studio/...` (Product Studio). Every change answers with the whole
 * `StudioView`.
 */

/**
 * Where a handed story got to, worked out from GitHub's synced state every time the view is
 * read (nothing about it is stored): `waiting` (the issue is open with no pull request yet),
 * `pr_open`, `merged`, or `closed` (the issue was closed without a merged pull request).
 */
export const StudioStoryProgress = z.object({
  stage: z.enum(["waiting", "building", "pr_open", "merged", "closed"]),
  pr: z
    .object({ number: z.int().positive(), url: z.string(), state: z.string() })
    .nullable()
    .default(null),
  /** The factory work item that took it, when there is one. */
  factoryItemId: z.string().nullable().default(null),
  /** The factory's builder session, for a link to it. */
  sessionId: z.string().nullable().default(null),
});
export type StudioStoryProgress = z.infer<typeof StudioStoryProgress>;

/** Whether accepted stories can be handed to the factory now, and why not. */
export const StudioHandoff = z.object({
  ready: z.boolean(),
  /** Why hand-off can't happen (not a GitHub project), or null. */
  reason: z.string().nullable(),
  /** Set when hand-off works but the factory won't build the stories yet. */
  note: z.string().nullable(),
  /**
   * The linked Jira project ("PAY on bank.atlassian.net") when the project is linked to Jira:
   * each handed story is raised there too, under a Jira epic for its epic. Null otherwise.
   */
  jira: z.string().nullable().default(null),
});
export type StudioHandoff = z.infer<typeof StudioHandoff>;

/**
 * The project's vision file as Studio reads it: where it is, its goals, and its quality bar,
 * the app-wide requirements that apply to every story (shown at the top of the backlog and
 * added to every handed story's acceptance criteria).
 */
export const StudioVisionFile = z.object({
  path: z.string(),
  exists: z.boolean(),
  goals: z.array(StudioGoal),
  qualityBar: z.array(z.string()).default([]),
  /** When the file last changed, to tell whether gap analysis ran on this version; null when missing. */
  changedAt: z.string().nullable().default(null),
});
export type StudioVisionFile = z.infer<typeof StudioVisionFile>;

export const StudioView = z.object({
  doc: StudioDoc,
  vision: StudioVisionFile,
  /** The legacy mapping; empty while the project has no legacy source. */
  legacy: StudioLegacyView.default({
    sourceId: null,
    modules: [],
    scans: [],
    inventory: [],
    inventoryVersion: "",
  }),
  /** By story id, for handed stories only. */
  progress: z.record(z.string(), StudioStoryProgress),
  handoff: StudioHandoff,
  /**
   * Whether the repository has real code, from a cheap count of its source files and lines: with
   * none (an empty project or a starter shell) the codebase step isn't needed.
   */
  code: z
    .object({
      sourceFiles: z.int().nonnegative(),
      lines: z.int().nonnegative(),
      real: z.boolean(),
    })
    .default({ sourceFiles: 0, lines: 0, real: false }),
  /** Bytes Studio keeps for this project: its record, its working data file, read sources' text. */
  storage: z
    .object({
      record: z.int().nonnegative(),
      work: z.int().nonnegative(),
      sources: z.int().nonnegative(),
    })
    .default({ record: 0, work: 0, sources: 0 }),
  /** Tokens and cost of every Studio agent call on this project, all time and this month. */
  usage: z
    .object({
      total: StudioUsage,
      month: StudioUsage,
      /** The models that answered this month, most calls first. */
      models: z.array(z.object({ model: z.string(), calls: z.int().positive() })).default([]),
    })
    .default({ total: STUDIO_NO_USAGE, month: STUDIO_NO_USAGE, models: [] }),
});
export type StudioView = z.infer<typeof StudioView>;

/** Ask the agent to draft the vision file from a paragraph (and the file as it stands). */
export const DraftStudioVisionRequest = z.object({
  paragraph: z.string().trim().min(20).max(8_000),
});
export type DraftStudioVisionRequest = z.infer<typeof DraftStudioVisionRequest>;

export const AddStudioSourceRequest = z
  .object({
    kind: StudioSourceKind.exclude(["read", "site"]),
    // A legacy source's path may be any folder on this computer (another checkout).
    title: z.string().trim().min(1).max(200),
    path: z.string().trim().max(1_000).default(""),
    text: z.string().trim().max(40_000).default(""),
    ...StudioSourcePurpose.shape,
  })
  .refine((r) => (r.kind === "note" ? r.text.length > 0 : r.path.length > 0), {
    message: "A note needs its text; a file or folder needs its path",
  });
export type AddStudioSourceRequest = z.infer<typeof AddStudioSourceRequest>;

/** A source read the way Requirements reads one, with what it is for. */
export const AddStudioReadSourceRequest = z.intersection(
  AddBriefSourceRequest,
  StudioSourcePurpose,
);
export type AddStudioReadSourceRequest = z.infer<typeof AddStudioReadSourceRequest>;

/**
 * Clear Studio's data for a project: `all` empties the whole record (sources and their text, the
 * map, evidence, runs, the current-state map), `code` only the current-state map and the code's
 * evidence. Files in the repository (the vision file, the legacy inventory) stay.
 */
export const ClearStudioRequest = z.object({ what: z.enum(["all", "code"]) });
export type ClearStudioRequest = z.infer<typeof ClearStudioRequest>;

/** Dismiss findings so synthesis leaves them out, or restore them. */
export const DismissStudioFindingsRequest = z.object({
  ids: z.array(z.string().min(1)).min(1).max(3_000),
  dismissed: z.boolean(),
});
export type DismissStudioFindingsRequest = z.infer<typeof DismissStudioFindingsRequest>;

/**
 * Accept or reject changes a synthesis proposed. For a conflict, `pick` is the evidence id of the
 * side the person goes with; for a dispute, the option's `says`, as one specialist can offer more
 * than one (accepting without a pick only notes it).
 */
/**
 * What a gap set aside by "Clear these" reads as: it came from an older gap analysis, and isn't a
 * no, so the next gap analysis may propose it again.
 */
export const STUDIO_CLEARED = "Cleared: from an older gap analysis";

/** A change the person turned down, as later gap analyses take it: not one they only cleared. */
export const turnedDown = (c: { status: string; resolution: string | null }) =>
  c.status === "rejected" && c.resolution !== STUDIO_CLEARED;

/**
 * The person's yes or no on waiting changes. `clear` sets them aside as from an older gap
 * analysis (not a no), and `reopen` brings cleared ones back to wait again (its undo).
 */
export const DecideStudioChangesRequest = z.object({
  ids: z.array(z.string().min(1)).min(1).max(1_000),
  decision: z.enum(["accept", "reject", "clear", "reopen"]),
  pick: z.string().nullable().default(null),
});
export type DecideStudioChangesRequest = z.infer<typeof DecideStudioChangesRequest>;

/**
 * The person's edit of what a waiting change becomes: its title, description, status (for a
 * capability) and acceptance criteria (for a story). Only the parts that apply are used; with
 * `accept`, the edited change is applied to the map at once.
 */
export const EditStudioChangeRequest = z.object({
  title: z.string().trim().min(1).max(400),
  summary: z.string().trim().max(4_000).default(""),
  state: z.enum(["built", "partial", "missing"]).nullable().default(null),
  /** What is still missing (a capability's gap); null leaves it as it is, "" clears it. */
  gap: z.string().trim().max(1_000).nullable().default(null),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).max(12).default([]),
  accept: z.boolean().default(false),
});
export type EditStudioChangeRequest = z.infer<typeof EditStudioChangeRequest>;

/** Ask the panel to rework one waiting change, following the person's note. */
export const ReworkStudioChangeRequest = z.object({
  note: z.string().trim().min(1).max(2_000),
});
export type ReworkStudioChangeRequest = z.infer<typeof ReworkStudioChangeRequest>;

/** Ask what a waiting change or question means; the answer decides nothing. */
export const AskAboutStudioChangeRequest = z.object({
  question: z.string().trim().min(1).max(1_000),
});
export type AskAboutStudioChangeRequest = z.infer<typeof AskAboutStudioChangeRequest>;

/** Start a synthesis; `focus` names one domain or area to scan, empty for the whole product. */
export const RunStudioScanRequest = z.object({
  focus: z.string().trim().max(200).default(""),
  /** Break down one capability into epics and stories, instead of synthesizing the whole map. */
  capabilityId: z.string().nullable().default(null),
  /** Resume a run that stopped, from the last step it finished. */
  resume: z.string().nullable().default(null),
});
export type RunStudioScanRequest = z.infer<typeof RunStudioScanRequest>;

/** Edit a story, or decide on it. A handed story can't change. */
export const UpdateStudioStoryRequest = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  summary: z.string().trim().max(4_000).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).max(30).optional(),
  status: z.enum(["proposed", "accepted", "rejected"]).optional(),
});
export type UpdateStudioStoryRequest = z.infer<typeof UpdateStudioStoryRequest>;

/** Accept, reject or reopen several stories at once (handed ones are skipped). */
export const DecideStudioStoriesRequest = z.object({
  storyIds: z.array(Id).min(1).max(500),
  status: z.enum(["proposed", "accepted", "rejected"]),
});
export type DecideStudioStoriesRequest = z.infer<typeof DecideStudioStoriesRequest>;

/** The person's word on capabilities the code calls built (`StudioBuiltAnswer`). */
export const ConfirmStudioBuiltRequest = z.object({
  capabilityIds: z.array(Id).min(1).max(500),
  answer: StudioBuiltAnswer,
});
export type ConfirmStudioBuiltRequest = z.infer<typeof ConfirmStudioBuiltRequest>;

/** Say that capabilities are new in this app (the old app has nothing like them), or take it back. */
export const MarkStudioNewRequest = z.object({
  capabilityIds: z.array(Id).min(1).max(500),
  newInApp: z.boolean(),
});
export type MarkStudioNewRequest = z.infer<typeof MarkStudioNewRequest>;

/** Hand accepted stories to the factory: one issue each. */
export const HandStudioStoriesRequest = z.object({
  storyIds: z.array(Id).min(1).max(100),
});
export type HandStudioStoriesRequest = z.infer<typeof HandStudioStoriesRequest>;

export const HandStudioStoriesResponse = z.object({
  view: StudioView,
  handed: z.array(
    z.object({
      storyId: Id,
      /** The factory work item it became. */
      itemId: Id,
      /** The Jira story raised beside it, when the project is linked to Jira. */
      jiraKey: z.string().nullable().default(null),
    }),
  ),
  failed: z.array(z.object({ storyId: Id, message: z.string() })),
  /** What went wrong on the Jira side; the work items were made all the same. */
  jiraError: z.string().nullable().default(null),
});
export type HandStudioStoriesResponse = z.infer<typeof HandStudioStoriesResponse>;

/** Ask the agent about a capability or an epic: one brainstorm round. */
export const StudioBrainstormRequest = z.object({
  kind: z.enum(["capability", "epic"]),
  id: z.string().min(1),
  question: z.string().trim().min(3).max(2_000),
});
export type StudioBrainstormRequest = z.infer<typeof StudioBrainstormRequest>;

/** Add ideas of a round (by their place in the round) to the backlog as proposed stories. */
export const AdoptStudioIdeasRequest = z.object({
  targetId: z.string().min(1),
  roundId: z.string().min(1),
  ideas: z.array(z.int().nonnegative()).min(1).max(12),
});
export type AdoptStudioIdeasRequest = z.infer<typeof AdoptStudioIdeasRequest>;
