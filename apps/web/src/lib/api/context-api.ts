import {
  ContextDocContent,
  ContextDraftContent,
  ContextDraftList,
  type ContextImportRequestInit,
  ContextImportResponse,
  ContextLibrary,
  type ContextPlanRequest,
  ContextPlanResponse,
  ContextPreview,
  type CreateContextDocRequestInit,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/context/...`: the project's context library (§12.7), the reference documents
 * in `.codefactory/context/` that agents get in their briefs and read on demand.
 */
export interface ContextApi {
  /** Every document with how often it reached agents, and the files that aren't usable. */
  library(projectId: string): Promise<ContextLibrary>;
  /** One document with its file's text. 404 `context_not_found`, 422 `context_invalid`. */
  doc(projectId: string, slug: string): Promise<ContextDocContent>;
  /** A new document from its fields. 409 `context_exists`. */
  create(projectId: string, req: CreateContextDocRequestInit): Promise<ContextDocContent>;
  /** Replace a document's file as written. 400 `context_invalid` when it isn't a document. */
  save(projectId: string, slug: string, contents: string): Promise<ContextDocContent>;
  remove(projectId: string, slug: string): Promise<void>;
  /** Stamp the document as reviewed now (`lastReviewedAt`). */
  markReviewed(projectId: string, slug: string): Promise<ContextDocContent>;
  /** What a draft parses to, before it is saved. Changes nothing. */
  preview(projectId: string, contents: string): Promise<ContextPreview>;
  /** What a brief for this work would carry. Changes nothing. */
  plan(projectId: string, req: ContextPlanRequest): Promise<ContextPlanResponse>;
  /** Documents an import proposed, waiting for a person (`.codefactory/context-drafts/`). */
  drafts(projectId: string): Promise<ContextDraftList>;
  /** One draft with its text and the document it would replace. 404 `context_draft_not_found`. */
  draft(projectId: string, slug: string): Promise<ContextDraftContent>;
  /** Move a draft into the library, as it is or as edited (`contents`). */
  approveDraft(projectId: string, slug: string, contents?: string): Promise<ContextDocContent>;
  /** Delete a draft. */
  rejectDraft(projectId: string, slug: string): Promise<void>;
  /**
   * Start an agent session that reads a website and proposes drafts. `already_running` while an
   * import of the same site is under way.
   */
  importSite(projectId: string, req: ContextImportRequestInit): Promise<ContextImportResponse>;
}

const enc = encodeURIComponent;

export function httpContextApi(http: Fetcher): ContextApi {
  const { get, post, call } = http;
  const base = (id: string) => `/projects/${enc(id)}/context`;
  const content = (v: unknown) => ContextDocContent.parse(v);
  return {
    library: (id) => get(base(id), (v) => ContextLibrary.parse(v)),
    doc: (id, slug) => get(`${base(id)}/doc?slug=${enc(slug)}`, content),
    create: (id, req) => post(`${base(id)}/doc`, req, content),
    save: (id, slug, contents) => call("PUT", `${base(id)}/doc`, { slug, contents }, content),
    async remove(id, slug) {
      await call("DELETE", `${base(id)}/doc?slug=${enc(slug)}`);
    },
    markReviewed: (id, slug) => post(`${base(id)}/reviewed`, { slug }, content),
    preview: (id, contents) =>
      post(`${base(id)}/preview`, { contents }, (v) => ContextPreview.parse(v)),
    plan: (id, req) => post(`${base(id)}/plan`, req, (v) => ContextPlanResponse.parse(v)),
    drafts: (id) => get(`${base(id)}/drafts`, (v) => ContextDraftList.parse(v)),
    draft: (id, slug) =>
      get(`${base(id)}/drafts/doc?slug=${enc(slug)}`, (v) => ContextDraftContent.parse(v)),
    approveDraft: (id, slug, contents) =>
      post(`${base(id)}/drafts/approve`, { slug, ...(contents ? { contents } : {}) }, content),
    async rejectDraft(id, slug) {
      await call("DELETE", `${base(id)}/drafts/doc?slug=${enc(slug)}`);
    },
    importSite: (id, req) => post(`${base(id)}/import`, req, (v) => ContextImportResponse.parse(v)),
  };
}
