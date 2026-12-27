import {
  DraftStudioVisionRequest,
  SaveStudioVisionRequest,
  type StudioView,
} from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/**
 * `/api/projects/:id/studio/...`: a project's Product Studio. Mounted under `/projects`. Every
 * route answers 404 `studio_off` while Product Studio is switched off, and every change answers
 * the whole `StudioView`.
 *
 * Vision: `vision/draft` starts the agent's draft from a paragraph (409 `studio_vision_drafting`
 * while one runs), PUT saves the person's edits, DELETE discards it; `vision/edit` starts a draft
 * from the vision in force; `vision/approve` makes the draft the next version (409
 * `studio_no_draft`, `studio_vision_incomplete`).
 */
export function projectStudioRoutes(s: AppServices) {
  const id = (c: { req: { param: (k: "id") => string } }) => c.req.param("id");
  return new Hono()
    .get("/:id/studio", (c) => c.json<StudioView>(s.studio.view(id(c))))
    .post("/:id/studio/vision/draft", jsonBody(DraftStudioVisionRequest), (c) =>
      c.json<StudioView>(s.studio.vision.draft(id(c), c.req.valid("json").paragraph)),
    )
    .put("/:id/studio/vision/draft", jsonBody(SaveStudioVisionRequest), (c) =>
      c.json<StudioView>(s.studio.vision.save(id(c), c.req.valid("json"))),
    )
    .delete("/:id/studio/vision/draft", (c) => c.json<StudioView>(s.studio.vision.discard(id(c))))
    .post("/:id/studio/vision/edit", (c) => c.json<StudioView>(s.studio.vision.edit(id(c))))
    .post("/:id/studio/vision/approve", (c) => c.json<StudioView>(s.studio.vision.approve(id(c))));
}
