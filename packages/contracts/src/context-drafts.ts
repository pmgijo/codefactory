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
 * Context drafts and the site import (§12.7). An import is an agent session that reads a website
 * in the session browser and proposes context documents. Its proposals are drafts: files in
 * `.codefactory/context-drafts/`, which no brief and no agent tool reads. A person approves a
 * draft, which moves it into the library, or rejects it, which deletes it.
 */

/** Repo-relative folder of drafts waiting for a person. Never read as part of the library. */
export const CONTEXT_DRAFTS_DIR = ".codefactory/context-drafts";

/** Most drafts a project holds; further proposals are refused until some are decided. */
export const CONTEXT_MAX_DRAFTS = 200;

/** Work key prefix of an import session; `submit_context_draft` is listed only to those. */
export const CONTEXT_IMPORT_WORK_KEY_PREFIX = "context-import:";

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

/** What an import session proposes with `submit_context_draft`. */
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

/** Most pages one import may read. */
export const CONTEXT_IMPORT_MAX_PAGES = 50;

/** `POST /api/projects/:id/context/import`: start an import session for a website. */
export const ContextImportRequest = z.object({
  /** The page to start from; child pages are followed from it. */
  url: z
    .string()
    .trim()
    .max(2_000)
    .refine((u) => {
      try {
        return ["http:", "https:"].includes(new URL(u).protocol);
      } catch {
        return false;
      }
    }, "Enter an http or https address"),
  /** Most pages to read. */
  maxPages: z.int().min(1).max(CONTEXT_IMPORT_MAX_PAGES).default(15),
  /** How many links deep to follow from the start page (0: that page only). */
  maxDepth: z.int().min(0).max(3).default(1),
  /** The library folder the drafts go under, e.g. `regulatory`; the agent chooses when omitted. */
  dir: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63})?$/)
    .optional(),
  /** What to look for or leave out, in the person's words. */
  notes: z.string().trim().max(2_000).optional(),
});
export type ContextImportRequest = z.infer<typeof ContextImportRequest>;
export type ContextImportRequestInit = z.input<typeof ContextImportRequest>;

/** The import's session, or why none started (an import of the same site is running). */
export const ContextImportResponse = z.discriminatedUnion("status", [
  z.object({ status: z.literal("started"), sessionId: Id }),
  z.object({ status: z.literal("already_running"), sessionId: Id.nullable() }),
]);
export type ContextImportResponse = z.infer<typeof ContextImportResponse>;
