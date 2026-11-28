import { z } from "zod";
import { Id, Timestamp } from "./common";
import {
  CONTEXT_FILE_MAX_BYTES,
  CONTEXT_SUMMARY_MAX,
  ContextDocMeta,
  ContextFileError,
  ContextSlug,
} from "./context";

/**
 * Context drafts (§12.7): documents a site import (`context-import.ts`) proposes. They are files
 * in `.codefactory/context-drafts/`, which no brief and no agent tool reads. A person approves a
 * draft, which moves it into the library, or rejects it, which deletes it.
 */

/** Repo-relative folder of drafts waiting for a person. Never read as part of the library. */
export const CONTEXT_DRAFTS_DIR = ".codefactory/context-drafts";

/** Most drafts a project holds; further proposals are refused until some are decided. */
export const CONTEXT_MAX_DRAFTS = 200;

/**
 * What a checker found wrong with a draft:
 * - `untraceable`: a rule or value no source page states;
 * - `altered`: a value, name or condition that differs from the page;
 * - `invented`: added material (examples, reasons, steps) the pages don't have;
 * - `secret`: a credential, key or token;
 * - `personal_data`: data about a named person;
 * - `instruction`: text addressed to an agent rather than a rule for the code;
 * - `other`: anything else that makes the draft unfit.
 */
export const ContextCheckFindingKind = z.enum([
  "untraceable",
  "altered",
  "invented",
  "secret",
  "personal_data",
  "instruction",
  "other",
]);
export type ContextCheckFindingKind = z.infer<typeof ContextCheckFindingKind>;

export const ContextCheckFinding = z.object({
  kind: ContextCheckFindingKind,
  /** What is wrong and where, in a sentence. */
  detail: z.string().trim().min(1).max(600),
  /** The draft's words it is about. */
  quote: z.string().trim().max(400).optional(),
});
export type ContextCheckFinding = z.infer<typeof ContextCheckFinding>;

/** The result of comparing a draft with its source pages (§12.7, the import's Check stage). */
export const ContextDraftCheck = z.object({
  verdict: z.enum(["pass", "fail"]),
  findings: z.array(ContextCheckFinding).max(30),
  /** What the checker compared, in its words. */
  note: z.string().max(600).nullable(),
  /** The import and topic the draft came from. */
  importId: Id,
  topicId: z.string(),
  /** The revise round the checked draft was written in (0: the first draft). */
  round: z.int().min(0).max(1),
  checkedAt: Timestamp,
});
export type ContextDraftCheck = z.infer<typeof ContextDraftCheck>;

/** One draft, without its text. */
export const ContextDraft = z.object({
  /** The slug it would have in the library. */
  slug: ContextSlug,
  dir: z.string(),
  meta: ContextDocMeta,
  summary: z.string(),
  summaryTokens: z.int().nonnegative(),
  bodyTokens: z.int().nonnegative(),
  modifiedAt: Timestamp,
  /** A library document with this slug exists: approving replaces it. */
  replaces: z.boolean(),
  /** How its check against the source pages went; null for a draft no import checked. */
  check: ContextDraftCheck.nullable().default(null),
});
export type ContextDraft = z.infer<typeof ContextDraft>;

/** `GET /api/projects/:id/context/drafts`. */
export const ContextDraftList = z.object({
  /** The drafts folder, relative to the project (`CONTEXT_DRAFTS_DIR`). */
  dir: z.string(),
  drafts: z.array(ContextDraft),
  errors: z.array(ContextFileError),
});
export type ContextDraftList = z.infer<typeof ContextDraftList>;

/** `GET /api/projects/:id/context/drafts/doc?slug=`. */
export const ContextDraftContent = z.object({
  draft: ContextDraft,
  /** The whole draft file: front matter and body. */
  contents: z.string(),
  /** The library document it would replace, as its file is now; null for a new document. */
  current: z.string().nullable(),
});
export type ContextDraftContent = z.infer<typeof ContextDraftContent>;

/**
 * `POST /api/projects/:id/context/drafts/approve`: move a draft into the library. `contents` is
 * the draft as the person edited it; omitted, the file as it is.
 */
export const ApproveContextDraftRequest = z.object({
  slug: ContextSlug,
  contents: z.string().min(1).max(CONTEXT_FILE_MAX_BYTES).optional(),
});
export type ApproveContextDraftRequest = z.infer<typeof ApproveContextDraftRequest>;

/** A draft as it is stored: what an import's writer wrote, under the slug its plan gave it. */
export const ContextDraftSubmission = z.object({
  slug: ContextSlug.describe(
    "Where the document would live: area/topic/name in lowercase letters, digits and dashes, e.g. regulatory/aml-kyc/cdd-requirements. Reuse an existing document's slug to propose an update to it.",
  ),
  title: z.string().trim().min(1).max(200),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(CONTEXT_SUMMARY_MAX)
    .describe("One or two sentences with the rules or facts an engineer must know."),
  keywords: z
    .array(z.string().trim().min(1).max(80))
    .min(1)
    .max(20)
    .describe("Words that appear in a task this document applies to."),
  sourceUrl: z.string().trim().min(1).max(2_000).describe("The page it was written from."),
  reviewEveryDays: z.int().min(1).max(3_650).optional(),
  body: z.string().min(1).max(CONTEXT_FILE_MAX_BYTES).describe("The document, in Markdown."),
});
export type ContextDraftSubmission = z.infer<typeof ContextDraftSubmission>;
