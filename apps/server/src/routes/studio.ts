import {
  AddStudioSourceRequest,
  DecideStudioStoriesRequest,
  DraftStudioVisionRequest,
  HandStudioStoriesRequest,
  type HandStudioStoriesResponse,
  RunStudioScanRequest,
  SaveStudioVisionRequest,
  type StudioView,
  UpdateStudioStoryRequest,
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
 *
 * Sources: POST adds a file, folder (inside the project folder; 400 `studio_source_outside`,
 * `studio_source_missing`, `studio_source_kind`; 409 `studio_source_duplicate`) or note; DELETE
 * removes one. `scans` starts a scan (409 `studio_scan_running`).
 *
 * Stories: PUT edits or decides on one (409 `studio_story_handed`), `stories/decide` accepts,
 * rejects or reopens several (handed ones are skipped). `stories/hand` raises a GitHub issue for
 * each accepted story, for the factory (409 `studio_handoff_unavailable`); a story that couldn't
 * be handed is listed in `failed` with the reason.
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
    .post("/:id/studio/vision/approve", (c) => c.json<StudioView>(s.studio.vision.approve(id(c))))
    .post("/:id/studio/sources", jsonBody(AddStudioSourceRequest), (c) =>
      c.json<StudioView>(s.studio.scans.addSource(id(c), c.req.valid("json"))),
    )
    .delete("/:id/studio/sources/:sourceId", (c) =>
      c.json<StudioView>(s.studio.scans.removeSource(id(c), c.req.param("sourceId"))),
    )
    .post("/:id/studio/scans", jsonBody(RunStudioScanRequest), (c) =>
      c.json<StudioView>(s.studio.scans.run(id(c), c.req.valid("json").focus)),
    )
    .put("/:id/studio/stories/:storyId", jsonBody(UpdateStudioStoryRequest), (c) =>
      c.json<StudioView>(
        s.studio.stories.update(id(c), c.req.param("storyId"), c.req.valid("json")),
      ),
    )
    .post("/:id/studio/stories/decide", jsonBody(DecideStudioStoriesRequest), (c) =>
      c.json<StudioView>(s.studio.stories.decide(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/stories/hand", jsonBody(HandStudioStoriesRequest), async (c) => {
      s.studio.assertOn();
      return c.json<HandStudioStoriesResponse>(
        await s.studio.handoffWork.hand(id(c), c.req.valid("json").storyIds),
      );
    });
}
