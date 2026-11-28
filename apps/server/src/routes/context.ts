import {
  ApproveContextDraftRequest,
  type ContextDocContent,
  ContextDocQuery,
  type ContextDraftContent,
  type ContextDraftList,
  type ContextImportList,
  ContextImportRequest,
  type ContextImportResponse,
  type ContextImportView,
  type ContextLibrary,
  ContextPlanRequest,
  type ContextPlanResponse,
  type ContextPreview,
  ContextPreviewRequest,
  CreateContextDocRequest,
  type DeleteContextDocResponse,
  PutContextDocRequest,
  ResumeContextImportRequest,
  RetryContextImportTopicRequest,
} from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody, queryOf } from "./validate";

/**
 * `/api/projects/:id/context/...`: the project's context library (§12.7). Mounted under
 * `/projects`. Documents are named by slug in the query or the body, since a slug holds `/`.
 * `doc` reads (404 `context_not_found`, 422 `context_invalid` for a file that doesn't parse),
 * creates (409 `context_exists`), replaces and deletes one; writes refuse a file that isn't a
 * valid document (400 `context_invalid`). `reviewed` stamps `lastReviewedAt`. `preview` parses a
 * draft and `plan` shows what a brief for some work would carry; neither changes anything.
 *
 * `drafts` lists the documents an import proposed (`.codefactory/context-drafts/`); `drafts/doc`
 * reads one with the document it would replace (404 `context_draft_not_found`) and, with DELETE,
 * rejects it; `drafts/approve` moves one into the library, optionally as edited.
 *
 * `import` starts a site import, the staged pipeline that writes and checks those drafts
 * (`already_running` with its id while one of the same site hasn't finished; 409
 * `context_import_no_provider` when no provider can run it). `imports` lists a project's imports
 * and `imports/:importId` reads one with its spend (404 `context_import_not_found`); `stop`,
 * `resume` and `retry` are what a person does to one.
 */
export function projectContextRoutes(s: AppServices) {
  const ctx = s.context;
  return new Hono()
    .get("/:id/context", (c) => c.json<ContextLibrary>(ctx.library(c.req.param("id"))))
    .get("/:id/context/doc", queryOf(ContextDocQuery), (c) =>
      c.json<ContextDocContent>(ctx.get(c.req.param("id"), c.req.valid("query").slug)),
    )
    .post("/:id/context/doc", jsonBody(CreateContextDocRequest), (c) =>
      c.json<ContextDocContent>(ctx.create(c.req.param("id"), c.req.valid("json")), 201),
    )
    .put("/:id/context/doc", jsonBody(PutContextDocRequest), (c) => {
      const { slug, contents } = c.req.valid("json");
      return c.json<ContextDocContent>(ctx.put(c.req.param("id"), slug, contents));
    })
    .delete("/:id/context/doc", queryOf(ContextDocQuery), (c) => {
      const { slug } = c.req.valid("query");
      ctx.remove(c.req.param("id"), slug);
      return c.json<DeleteContextDocResponse>({ slug });
    })
    .post("/:id/context/reviewed", jsonBody(ContextDocQuery), (c) =>
      c.json<ContextDocContent>(ctx.markReviewed(c.req.param("id"), c.req.valid("json").slug)),
    )
    .post("/:id/context/preview", jsonBody(ContextPreviewRequest), (c) => {
      // Checks the project exists, like every other route here.
      s.projects.get(c.req.param("id"));
      return c.json<ContextPreview>(ctx.preview(c.req.valid("json").contents));
    })
    .post("/:id/context/plan", jsonBody(ContextPlanRequest), (c) =>
      c.json<ContextPlanResponse>(
        ctx.plan(c.req.param("id"), c.req.valid("json"), c.req.valid("json").choice),
      ),
    )
    .get("/:id/context/drafts", (c) =>
      c.json<ContextDraftList>(s.contextDrafts.list(c.req.param("id"))),
    )
    .get("/:id/context/drafts/doc", queryOf(ContextDocQuery), (c) =>
      c.json<ContextDraftContent>(
        s.contextDrafts.get(c.req.param("id"), c.req.valid("query").slug),
      ),
    )
    .post("/:id/context/drafts/approve", jsonBody(ApproveContextDraftRequest), (c) => {
      const { slug, contents } = c.req.valid("json");
      return c.json<ContextDocContent>(s.contextDrafts.approve(c.req.param("id"), slug, contents));
    })
    .delete("/:id/context/drafts/doc", queryOf(ContextDocQuery), (c) => {
      const { slug } = c.req.valid("query");
      s.contextDrafts.reject(c.req.param("id"), slug);
      return c.json<DeleteContextDocResponse>({ slug });
    })
    .post("/:id/context/import", jsonBody(ContextImportRequest), async (c) =>
      c.json<ContextImportResponse>(
        await s.contextImports.begin(c.req.param("id"), c.req.valid("json")),
      ),
    )
    .get("/:id/context/imports", (c) =>
      c.json<ContextImportList>(s.contextImports.list(c.req.param("id"))),
    )
    .get("/:id/context/imports/:importId", (c) =>
      c.json<ContextImportView>(s.contextImports.view(c.req.param("id"), c.req.param("importId"))),
    )
    .post("/:id/context/imports/:importId/stop", async (c) =>
      c.json<ContextImportView>(
        await s.contextImports.stopImport(c.req.param("id"), c.req.param("importId")),
      ),
    )
    .post(
      "/:id/context/imports/:importId/resume",
      jsonBody(ResumeContextImportRequest),
      async (c) =>
        c.json<ContextImportView>(
          await s.contextImports.resumeImport(
            c.req.param("id"),
            c.req.param("importId"),
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/:id/context/imports/:importId/retry",
      jsonBody(RetryContextImportTopicRequest),
      async (c) =>
        c.json<ContextImportView>(
          await s.contextImports.retry(
            c.req.param("id"),
            c.req.param("importId"),
            c.req.valid("json").topicId,
          ),
        ),
    );
}
