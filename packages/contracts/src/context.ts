import { z } from "zod";
import { Timestamp } from "./common";
import { WorkType } from "./factory-pipeline";

/**
 * The context library (§12.7): a project's reference documents (policies, architecture, domain
 * rules) as Markdown files with YAML front matter under `.codefactory/context/`, at most two
 * folders deep. The files are the source of truth. Agents get the documents that match their work
 * as short summaries in their brief and read the rest on demand (`list_context`, `get_context`),
 * so a large library costs a brief no more than a small one (`context-select.ts`).
 */

/** Repo-relative folder of a project's context documents. */
export const CONTEXT_DIR = ".codefactory/context";

/** Largest context file read or written. */
export const CONTEXT_FILE_MAX_BYTES = 200_000;

/** Most documents read from one project's library; the rest are reported, not loaded. */
export const CONTEXT_MAX_DOCS = 2_000;

/** Longest summary a document may declare. */
export const CONTEXT_SUMMARY_MAX = 600;

const SEGMENT = "[a-z0-9][a-z0-9-]{0,63}";

/**
 * A document's id: its path under the context folder without `.md`, `/`-separated, e.g.
 * `regulatory/aml-kyc/cdd-requirements`. Lowercase letters, digits and dashes only, and at most
 * two folders, so it is always a safe relative path.
 */
export const ContextSlug = z
  .string()
  .max(200)
  .regex(
    new RegExp(`^${SEGMENT}(?:/${SEGMENT}){0,2}$`),
    "Use lowercase letters, digits and dashes, in at most two folders: area/topic/document",
  );
export type ContextSlug = z.infer<typeof ContextSlug>;

/**
 * When a document goes into a brief:
 * - `match` (default): when one of its keywords or tags appears in the work's text;
 * - `always`: in every brief of a matching work type (keep these few and short);
 * - `manual`: never by itself; agents find it with `list_context` and read it with `get_context`.
 */
export const ContextInject = z.enum(["match", "always", "manual"]);
export type ContextInject = z.infer<typeof ContextInject>;

const Term = z.string().trim().min(1).max(80);

/** A date written by hand (`2026-11-28`) reads as that day's start. */
const ReviewedAt = z.preprocess(
  (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00.000Z` : v),
  Timestamp,
);

/** Front matter of a context document. Unknown keys are ignored and kept in the file. */
export const ContextDocMeta = z.object({
  title: z.string().trim().min(1).max(200),
  /** What a brief carries instead of the document. Empty: the document's first paragraph. */
  summary: z.string().trim().max(CONTEXT_SUMMARY_MAX).default(""),
  /** Labels for people; they also match like keywords. */
  tags: z.array(Term).max(30).default([]),
  /** Words and phrases that, found in the work's text, bring the document into its brief. */
  keywords: z.array(Term).max(60).default([]),
  /** The pipelines it applies to; empty means all. */
  workTypes: z.array(WorkType).default([]),
  inject: ContextInject.default("match"),
  /** Where the document comes from (a policy site, a repository file), for whoever reviews it. */
  sourceUrl: z.string().trim().min(1).max(2_000).optional(),
  /** How often it should be checked against its source. Absent: never reported as overdue. */
  reviewEveryDays: z.int().min(1).max(3_650).optional(),
  /** When a person last confirmed it is current. */
  lastReviewedAt: ReviewedAt.optional(),
});
export type ContextDocMeta = z.infer<typeof ContextDocMeta>;
export type ContextDocMetaInit = z.input<typeof ContextDocMeta>;

/** How often a document reached agents; kept by CodeFactory, never written to the file. */
export const ContextDocStats = z.object({
  /** Briefs that carried its summary. */
  timesInjected: z.int().nonnegative().default(0),
  /** Times an agent read it in full with `get_context`. */
  timesPulled: z.int().nonnegative().default(0),
  lastInjectedAt: Timestamp.nullable().default(null),
  lastPulledAt: Timestamp.nullable().default(null),
});
export type ContextDocStats = z.infer<typeof ContextDocStats>;

/** One document of the library, without its text. */
export const ContextDoc = z.object({
  slug: ContextSlug,
  /** Its folder under the context folder (`regulatory/aml-kyc`); empty at the top level. */
  dir: z.string(),
  meta: ContextDocMeta,
  /** What briefs carry: `meta.summary`, else the start of the document. May be empty. */
  summary: z.string(),
  summaryTokens: z.int().nonnegative(),
  bodyTokens: z.int().nonnegative(),
  modifiedAt: Timestamp,
  stats: ContextDocStats,
});
export type ContextDoc = z.infer<typeof ContextDoc>;

/** A file in the context folder that isn't a usable document, with why. */
export const ContextFileError = z.object({ path: z.string(), message: z.string() });
export type ContextFileError = z.infer<typeof ContextFileError>;

/** `GET /api/projects/:id/context`. */
export const ContextLibrary = z.object({
  /** The folder, relative to the project (`CONTEXT_DIR`). */
  dir: z.string(),
  docs: z.array(ContextDoc),
  errors: z.array(ContextFileError),
});
export type ContextLibrary = z.infer<typeof ContextLibrary>;

/** `GET /api/projects/:id/context/doc?slug=`, and the answer to every write. */
export const ContextDocContent = z.object({
  doc: ContextDoc,
  /** The whole file: front matter and body. */
  contents: z.string(),
  /** The Markdown after the front matter. */
  body: z.string(),
});
export type ContextDocContent = z.infer<typeof ContextDocContent>;

export const ContextDocQuery = z.object({ slug: ContextSlug });
export type ContextDocQuery = z.infer<typeof ContextDocQuery>;

/** `POST /api/projects/:id/context/doc`: a new document from its fields (409 `context_exists`). */
export const CreateContextDocRequest = z.object({
  slug: ContextSlug,
  meta: ContextDocMeta,
  body: z.string().max(CONTEXT_FILE_MAX_BYTES).default(""),
});
export type CreateContextDocRequest = z.infer<typeof CreateContextDocRequest>;
export type CreateContextDocRequestInit = z.input<typeof CreateContextDocRequest>;

/** `PUT /api/projects/:id/context/doc`: replace a document's file as written. */
export const PutContextDocRequest = z.object({
  slug: ContextSlug,
  contents: z.string().min(1).max(CONTEXT_FILE_MAX_BYTES),
});
export type PutContextDocRequest = z.infer<typeof PutContextDocRequest>;

/** `POST /api/projects/:id/context/preview`: what a draft parses to, before it is saved. */
export const ContextPreviewRequest = z.object({
  contents: z.string().max(CONTEXT_FILE_MAX_BYTES),
});
export type ContextPreviewRequest = z.infer<typeof ContextPreviewRequest>;

export const ContextPreview = z.object({
  /** Null when the draft isn't a valid document (`problem` says why). */
  meta: ContextDocMeta.nullable(),
  problem: z.string().nullable(),
  summary: z.string(),
  summaryTokens: z.int().nonnegative(),
  bodyTokens: z.int().nonnegative(),
});
export type ContextPreview = z.infer<typeof ContextPreview>;

/** `DELETE /api/projects/:id/context/doc?slug=`. */
export const DeleteContextDocResponse = z.object({ slug: ContextSlug });
export type DeleteContextDocResponse = z.infer<typeof DeleteContextDocResponse>;

/** A rough token count for budgeting: four characters a token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** The folder part of a slug (`a/b/c` -> `a/b`); empty at the top level. */
export function contextDirOf(slug: string): string {
  const cut = slug.lastIndexOf("/");
  return cut < 0 ? "" : slug.slice(0, cut);
}

/**
 * Whether a document is due for review: `untracked` without `reviewEveryDays`, `overdue` once
 * that many days passed since `lastReviewedAt` (or it was never reviewed), else `fresh`.
 */
export type ContextFreshness = "untracked" | "fresh" | "overdue";

export function contextFreshness(
  meta: Pick<ContextDocMeta, "reviewEveryDays" | "lastReviewedAt">,
  now: Date,
): ContextFreshness {
  if (!meta.reviewEveryDays) return "untracked";
  if (!meta.lastReviewedAt) return "overdue";
  const age = now.getTime() - Date.parse(meta.lastReviewedAt);
  return age > meta.reviewEveryDays * 24 * 60 * 60 * 1000 ? "overdue" : "fresh";
}
