import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";
import type { SessionStatus } from "./entities/session";
import {
  BriefSourceKind,
  RequirementPriority,
  RequirementStatus,
  type RequirementsBrief,
} from "./requirements";
import { TeamsChatId, TeamsJoinUrl } from "./teams";

/** The requests and views of requirements briefs (§12.9). */

/** Largest file a source may be read from: 15 MB, as base64. */
export const BRIEF_FILE_MAX_BASE64 = 20_000_000;

export const CreateBriefRequest = z.object({
  title: z.string().trim().min(1).max(200),
});
export type CreateBriefRequest = z.infer<typeof CreateBriefRequest>;

export const RenameBriefRequest = z.object({
  title: z.string().trim().min(1).max(200),
});
export type RenameBriefRequest = z.infer<typeof RenameBriefRequest>;

/**
 * Add a source: text typed or pasted; a file (a Word document, a transcript, a page saved as HTML); a public `https` link the
 * server reads (an internal one is refused: paste its text with the link instead); or a Teams
 * meeting or chat, read with the person's Microsoft sign-in. Jira is where
 * the brief's work goes (as issues), not a source.
 */
export const AddBriefSourceRequest = z.discriminatedUnion("from", [
  z.object({
    from: z.literal("text"),
    kind: BriefSourceKind.exclude(["jira"]),
    title: z.string().trim().min(1).max(300),
    text: z.string().min(1).max(2_000_000),
    /** Where the text came from, kept for citations. */
    url: z.string().trim().max(2_000).optional(),
  }),
  z.object({
    from: z.literal("file"),
    kind: BriefSourceKind.exclude(["jira", "link"]),
    title: z.string().trim().min(1).max(300),
    /** The file's name, whose extension says how to read it (.docx, .vtt, .srt, .html, .txt, …). */
    name: z.string().trim().min(1).max(300),
    /** The file's bytes, base64. */
    base64: z.string().min(1).max(BRIEF_FILE_MAX_BASE64),
  }),
  z.object({
    /** A Teams meeting's chat and, where allowed, its transcript (`docs/teams-meeting-source.md`). */
    from: z.literal("teams"),
    joinUrl: TeamsJoinUrl,
    title: z.string().trim().max(300).optional(),
  }),
  z.object({
    /** A Teams chat (group, one-to-one or meeting), its latest messages. */
    from: z.literal("teams_chat"),
    chatId: TeamsChatId,
    title: z.string().trim().max(300).optional(),
    /** Limit to messages from the last N 24-hour days; absent reads the latest available messages. */
    lastDays: z.int().min(1).max(36_500).optional(),
  }),
  z.object({
    from: z.literal("link"),
    url: z.url().max(2_000),
    title: z.string().trim().max(300).optional(),
  }),
  z.object({
    /** A Confluence page, read through the Atlassian sign-in and its MCP server (as Jira is). */
    from: z.literal("confluence"),
    url: z.url().max(2_000),
    title: z.string().trim().max(300).optional(),
  }),
  z.object({
    /** A SharePoint or OneDrive file or folder, read through the Microsoft sign-in (as Teams is). */
    from: z.literal("sharepoint"),
    url: z.url().max(2_000),
    title: z.string().trim().max(300).optional(),
  }),
]);
export type AddBriefSourceRequest = z.infer<typeof AddBriefSourceRequest>;

/** Ask the analyst for a (new) draft, optionally with a note on what to change. */
export const DraftBriefRequest = z.object({
  /** The provider for a brief's first draft; later drafts keep the analyst's. */
  provider: ProviderId.optional(),
  note: z.string().trim().max(4_000).optional(),
});
export type DraftBriefRequest = z.infer<typeof DraftBriefRequest>;

/** A person's decision or edit on one requirement. */
export const UpdateRequirementRequest = z.object({
  status: RequirementStatus.optional(),
  title: z.string().trim().min(1).max(160).optional(),
  statement: z.string().trim().min(1).max(2_000).optional(),
  priority: RequirementPriority.optional(),
  acceptance: z.array(z.string().trim().min(1).max(600)).max(15).optional(),
  comment: z.string().max(2_000).optional(),
});
export type UpdateRequirementRequest = z.infer<typeof UpdateRequirementRequest>;

/** Answer an open question, or clear the answer with null. */
export const AnswerQuestionRequest = z.object({
  answer: z.string().trim().max(4_000).nullable(),
});
export type AnswerQuestionRequest = z.infer<typeof AnswerQuestionRequest>;

/**
 * A person's edit of a proposed work item before it is raised: what the issue will say. An item
 * already raised can't be changed here (change the issue itself).
 */
export const UpdateWorkItemRequest = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(6_000).optional(),
  acceptance: z.array(z.string().trim().min(1).max(600)).max(15).optional(),
  kind: z.enum(["epic", "story", "task"]).optional(),
  size: z.enum(["S", "M", "L", "XL"]).optional(),
});
export type UpdateWorkItemRequest = z.infer<typeof UpdateWorkItemRequest>;

/** An issue as it will be created: shown to the person before anything is sent. */
export const BriefIssuePreview = z.object({
  itemId: z.string(),
  target: z.enum(["github", "jira"]),
  /** Jira: the issue type; GitHub: the labels. */
  type: z.string(),
  title: z.string(),
  body: z.string(),
  /** Jira: the epic's work item id this goes under, when that epic was raised first. */
  parentKey: z.string().nullable(),
});
export type BriefIssuePreview = z.infer<typeof BriefIssuePreview>;

/** Turn work items into issues. */
export const CreateBriefIssuesRequest = z.object({
  target: z.enum(["github", "jira"]),
  itemIds: z.array(z.string().max(10)).min(1).max(80),
  /** Jira only: the type of every issue created; default "Story" (epics are made as "Epic"). */
  issueType: z.string().trim().min(1).max(60).optional(),
});
export type CreateBriefIssuesRequest = z.infer<typeof CreateBriefIssuesRequest>;

export const CreateBriefIssuesResponse = z.object({
  created: z.array(z.object({ itemId: z.string(), key: z.string(), url: z.string() })),
  failed: z.array(z.object({ itemId: z.string(), message: z.string() })),
});
export type CreateBriefIssuesResponse = z.infer<typeof CreateBriefIssuesResponse>;

/** Something in the draft a person should look at before approving. */
export const BriefFinding = z.object({
  /** The requirement or question it is about (`R-3`, `Q-1`), or `brief`. */
  target: z.string(),
  severity: z.enum(["block", "warn", "info"]),
  message: z.string(),
});
export type BriefFinding = z.infer<typeof BriefFinding>;

/** How far a requirement got, from the issues its work items became. */
export const RequirementProgressState = z.enum([
  "not_planned",
  "not_started",
  "in_progress",
  "done",
  "descoped",
]);
export type RequirementProgressState = z.infer<typeof RequirementProgressState>;

export const RequirementProgress = z.object({
  requirementId: z.string(),
  title: z.string(),
  priority: RequirementPriority,
  state: RequirementProgressState,
  issues: z.array(
    z.object({
      key: z.string(),
      url: z.string(),
      title: z.string(),
      state: z.enum(["open", "closed", "unknown"]),
      /** Open pull requests and merged ones naming the issue (GitHub only). */
      prs: z.array(z.object({ number: z.int(), url: z.string(), state: z.string() })).default([]),
    }),
  ),
});
export type RequirementProgress = z.infer<typeof RequirementProgress>;

/** A brief in the project's list. */
export const BriefSummary = z.object({
  id: Id,
  title: z.string(),
  slug: z.string(),
  sources: z.int(),
  requirements: z.int(),
  accepted: z.int(),
  openQuestions: z.int(),
  workItems: z.int(),
  issues: z.int(),
  /** Requirements whose issues are all closed, of those with issues. */
  done: z.int(),
  approvedAt: Timestamp.nullable(),
  working: z.boolean(),
  updatedAt: Timestamp,
});
export type BriefSummary = z.infer<typeof BriefSummary>;

/** A brief with what the page shows around it. */
export interface BriefView {
  brief: RequirementsBrief;
  findings: BriefFinding[];
  /** The analyst session's status; null before the first draft is asked for. */
  analyst: { sessionId: string; status: SessionStatus } | null;
  /** True while the analyst is working on it. */
  working: boolean;
  progress: RequirementProgress[];
  /** Whether the project can take issues: a GitHub repository, a linked Jira project. */
  targets: { github: boolean; jira: string | null };
}

/** The text of one source, for the page's preview. */
export const BriefSourceText = z.object({
  id: z.string(),
  text: z.string(),
});
export type BriefSourceText = z.infer<typeof BriefSourceText>;
