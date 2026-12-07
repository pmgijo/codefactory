import {
  AddBriefSourceRequest,
  AnswerQuestionRequest,
  type BriefIssuePreview,
  BriefMessageRequest,
  type BriefSourceText,
  type BriefSummary,
  type BriefView,
  CreateBriefIssuesRequest,
  type CreateBriefIssuesResponse,
  CreateBriefRequest,
  DraftBriefRequest,
  RenameBriefRequest,
  type RequirementsBrief,
  UpdateRequirementRequest,
  UpdateWorkItemRequest,
} from "@codefactory/contracts";
import { Hono } from "hono";
import { z } from "zod";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

const NoteBody = z.object({ note: z.string().trim().max(4_000).optional() });

/**
 * `/api/projects/:id/requirements/...`: a project's requirements briefs (§12.9). Mounted under
 * `/projects`. Briefs are listed and created; a brief is read as a `BriefView` (with its findings,
 * analyst and progress). Sources are added (400 `brief_link_internal`, `brief_link_signin`,
 * `brief_source_unreadable`; 409 `brief_source_duplicate`), read and removed. `draft` starts or
 * messages the analyst; `message` is a brainstorm message. Requirements and questions take the
 * person's decisions and answers; `approve` writes the document (409 `brief_blocked`).
 * `breakdown` asks for the work items; `items/:itemId` edits or removes one before it is raised;
 * `issues/preview` shows what would be sent and `issues` creates them.
 */
export function projectRequirementsRoutes(s: AppServices) {
  const view = (id: string, briefId: string) => s.briefWork.view(id, briefId);
  return new Hono()
    .get("/:id/requirements", (c) => c.json<BriefSummary[]>(s.briefs.list(c.req.param("id"))))
    .post("/:id/requirements", jsonBody(CreateBriefRequest), (c) =>
      c.json<RequirementsBrief>(s.briefs.create(c.req.param("id"), c.req.valid("json"))),
    )
    .get("/:id/requirements/:briefId", (c) =>
      c.json<BriefView>(view(c.req.param("id"), c.req.param("briefId"))),
    )
    .put("/:id/requirements/:briefId", jsonBody(RenameBriefRequest), (c) => {
      const { id, briefId } = c.req.param();
      s.briefs.rename(id, briefId, c.req.valid("json").title);
      return c.json<BriefView>(view(id, briefId));
    })
    .delete("/:id/requirements/:briefId", (c) => {
      const { id, briefId } = c.req.param();
      s.briefs.archive(id, briefId);
      return c.json({ archived: briefId });
    })
    .post("/:id/requirements/:briefId/sources", jsonBody(AddBriefSourceRequest), async (c) => {
      const { id, briefId } = c.req.param();
      await s.briefs.addSource(id, briefId, c.req.valid("json"));
      return c.json<BriefView>(view(id, briefId));
    })
    .get("/:id/requirements/:briefId/sources/:sourceId", (c) => {
      const { id, briefId, sourceId } = c.req.param();
      return c.json<BriefSourceText>(s.briefs.sourceText(id, briefId, sourceId));
    })
    .delete("/:id/requirements/:briefId/sources/:sourceId", (c) => {
      const { id, briefId, sourceId } = c.req.param();
      s.briefs.removeSource(id, briefId, sourceId);
      return c.json<BriefView>(view(id, briefId));
    })
    .post("/:id/requirements/:briefId/draft", jsonBody(DraftBriefRequest), async (c) => {
      const { id, briefId } = c.req.param();
      await s.briefs.draft(id, briefId, c.req.valid("json"));
      return c.json<BriefView>(view(id, briefId));
    })
    .post("/:id/requirements/:briefId/message", jsonBody(BriefMessageRequest), async (c) => {
      const { id, briefId } = c.req.param();
      await s.briefs.message(id, briefId, c.req.valid("json"));
      return c.json<BriefView>(view(id, briefId));
    })
    .put(
      "/:id/requirements/:briefId/requirements/:reqId",
      jsonBody(UpdateRequirementRequest),
      (c) => {
        const { id, briefId, reqId } = c.req.param();
        s.briefs.updateRequirement(id, briefId, reqId, c.req.valid("json"));
        return c.json<BriefView>(view(id, briefId));
      },
    )
    .post("/:id/requirements/:briefId/accept-all", (c) => {
      const { id, briefId } = c.req.param();
      s.briefs.acceptAll(id, briefId);
      return c.json<BriefView>(view(id, briefId));
    })
    .put(
      "/:id/requirements/:briefId/questions/:questionId",
      jsonBody(AnswerQuestionRequest),
      (c) => {
        const { id, briefId, questionId } = c.req.param();
        s.briefs.answer(id, briefId, questionId, c.req.valid("json"));
        return c.json<BriefView>(view(id, briefId));
      },
    )
    .post("/:id/requirements/:briefId/approve", (c) => {
      const { id, briefId } = c.req.param();
      s.briefs.approve(id, briefId);
      return c.json<BriefView>(view(id, briefId));
    })
    .post("/:id/requirements/:briefId/breakdown", jsonBody(NoteBody), async (c) => {
      const { id, briefId } = c.req.param();
      await s.briefWork.breakdown(id, briefId, c.req.valid("json").note);
      return c.json<BriefView>(view(id, briefId));
    })
    .put("/:id/requirements/:briefId/items/:itemId", jsonBody(UpdateWorkItemRequest), (c) => {
      const { id, briefId, itemId } = c.req.param();
      s.briefWork.updateItem(id, briefId, itemId, c.req.valid("json"));
      return c.json<BriefView>(view(id, briefId));
    })
    .delete("/:id/requirements/:briefId/items/:itemId", (c) => {
      const { id, briefId, itemId } = c.req.param();
      s.briefWork.removeItem(id, briefId, itemId);
      return c.json<BriefView>(view(id, briefId));
    })
    .post("/:id/requirements/:briefId/issues/preview", jsonBody(CreateBriefIssuesRequest), (c) => {
      const { id, briefId } = c.req.param();
      return c.json<BriefIssuePreview[]>(s.briefWork.preview(id, briefId, c.req.valid("json")));
    })
    .post("/:id/requirements/:briefId/issues", jsonBody(CreateBriefIssuesRequest), async (c) => {
      const { id, briefId } = c.req.param();
      return c.json<CreateBriefIssuesResponse>(
        await s.briefWork.createIssues(id, briefId, c.req.valid("json")),
      );
    });
}
