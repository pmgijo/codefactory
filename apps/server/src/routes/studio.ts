import {
  AddBriefSourceRequest,
  AddStudioSignalRequest,
  AddStudioSourceRequest,
  AdoptStudioIdeasRequest,
  ClearStudioRequest,
  DecideStudioChangesRequest,
  DecideStudioStoriesRequest,
  DismissStudioFindingsRequest,
  DraftStudioVisionRequest,
  EditStudioChangeRequest,
  HandStudioStoriesRequest,
  type HandStudioStoriesResponse,
  ReworkStudioChangeRequest,
  RunStudioScanRequest,
  ScanLegacyModuleRequest,
  StudioBrainstormRequest,
  type StudioView,
  UpdateLegacyFeatureRequest,
  UpdateLegacyRuleRequest,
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
 * Vision: `vision/draft` starts the agent's draft of the vision file from a paragraph (409
 * `studio_vision_drafting` while one runs); DELETE discards it. The file itself is saved with
 * `PUT /api/projects/:id/vision`, as from the Vision tab.
 *
 * Sources: POST adds a file, folder (inside the project folder; 400 `studio_source_outside`,
 * `studio_source_missing`, `studio_source_kind`; 409 `studio_source_duplicate`) or note;
 * `sources/read` reads a meeting, chat, email, document, public link or Teams meeting or chat,
 * with the same request and errors as a requirements brief's source; DELETE removes one. Adding a source reads it into evidence in the background; `sources/:id/evidence` reads it again.
 * `scans` starts a synthesis, or with `capabilityId` one capability's breakdown (409
 * `studio_scan_running`, 404 `studio_capability_not_found`); with `resume` a stopped run carries on
 * from its checkpoint as a new run (404 `studio_scan_not_found`); `scans/:runId/cancel` stops one; `changes/decide` accepts or rejects
 * the changes it proposed (400 `studio_change_not_found`).
 *
 * Legacy: `legacy/scan` scans one module of the legacy source (409 `studio_no_legacy`,
 * `studio_legacy_scanning`; 400 `studio_legacy_module`, `studio_legacy_empty`) into its file in
 * `.codefactory/studio/legacy/`; `legacy/features/:id` sets a feature's treatment, epic or
 * capability; `legacy/rules/:id` keeps, changes or retires a rule (404 `studio_legacy_not_found`).
 * `legacy/map` maps every module that changed, a few at a time; `legacy/parity` compares each
 * capability the legacy features map to with the new code (409 `studio_parity_running`).
 *
 * Specialists: `epics/:epicId/review` asks the experience, policy and risk, codebase and
 * synthetic-user specialists to review an epic (404 `studio_epic_not_found`; 409
 * `studio_review_running`); each note lands on the epic's `review`.
 *
 * Signals: POST adds an audit finding, incident, feedback or metric; `signals/check` reads the
 * sources again in the background and raises a signal for each whose clauses changed (409
 * `studio_watch_running`); `signals/:id/draft` drafts a change proposal from it (404
 * `studio_signal_not_found`; 409 `studio_signal_drafting`, `studio_no_backlog`); DELETE dismisses.
 *
 * Brainstorm: POST asks the agent about a capability or epic (404 `studio_brainstorm_target`;
 * 409 `studio_brainstorm_busy` while it answers); `brainstorm/adopt` adds a round's ideas as
 * proposed stories; DELETE clears a brainstorm (its stories stay).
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
    .delete("/:id/studio/vision/draft", (c) => c.json<StudioView>(s.studio.vision.discard(id(c))))
    .post("/:id/studio/sources", jsonBody(AddStudioSourceRequest), async (c) =>
      c.json<StudioView>(await s.studio.scans.addSource(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/sources/read", jsonBody(AddBriefSourceRequest), async (c) =>
      c.json<StudioView>(await s.studio.scans.addReadSource(id(c), c.req.valid("json"))),
    )
    .delete("/:id/studio/sources/:sourceId", (c) =>
      c.json<StudioView>(s.studio.scans.removeSource(id(c), c.req.param("sourceId"))),
    )
    .post("/:id/studio/signals", jsonBody(AddStudioSignalRequest), (c) =>
      c.json<StudioView>(s.studio.signals.addSignal(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/signals/check", (c) => c.json<StudioView>(s.studio.signals.check(id(c))))
    .post("/:id/studio/signals/:signalId/draft", (c) =>
      c.json<StudioView>(s.studio.signals.draft(id(c), c.req.param("signalId"))),
    )
    .delete("/:id/studio/signals/:signalId", (c) =>
      c.json<StudioView>(s.studio.signals.dismiss(id(c), c.req.param("signalId"))),
    )
    .post("/:id/studio/scans", jsonBody(RunStudioScanRequest), (c) =>
      c.json<StudioView>(
        s.studio.synthesis.run(
          id(c),
          c.req.valid("json").focus,
          c.req.valid("json").capabilityId,
          c.req.valid("json").resume,
        ),
      ),
    )
    .post("/:id/studio/scans/:runId/cancel", (c) =>
      c.json<StudioView>(s.studio.synthesis.cancel(id(c), c.req.param("runId"))),
    )
    .post("/:id/studio/codebase", (c) => c.json<StudioView>(s.studio.codebase.index(id(c))))
    .post("/:id/studio/clear", jsonBody(ClearStudioRequest), (c) =>
      c.json<StudioView>(s.studio.clear(id(c), c.req.valid("json").what)),
    )
    .post("/:id/studio/findings/dismiss", jsonBody(DismissStudioFindingsRequest), (c) =>
      c.json<StudioView>(s.studio.dismiss(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/changes/decide", jsonBody(DecideStudioChangesRequest), (c) =>
      c.json<StudioView>(s.studio.review.decide(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/changes/:changeId/edit", jsonBody(EditStudioChangeRequest), (c) =>
      c.json<StudioView>(s.studio.rework.edit(id(c), c.req.param("changeId"), c.req.valid("json"))),
    )
    .post("/:id/studio/changes/:changeId/rework", jsonBody(ReworkStudioChangeRequest), (c) =>
      c.json<StudioView>(
        s.studio.rework.rework(id(c), c.req.param("changeId"), c.req.valid("json").note),
      ),
    )
    .delete("/:id/studio/changes/:changeId/rework", (c) =>
      c.json<StudioView>(s.studio.rework.cancel(id(c), c.req.param("changeId"))),
    )
    .post("/:id/studio/sources/:sourceId/evidence", (c) =>
      c.json<StudioView>(s.studio.evidence.read(id(c), c.req.param("sourceId"))),
    )
    .post("/:id/studio/legacy/map", (c) => c.json<StudioView>(s.studio.legacy.mapAll(id(c))))
    .post("/:id/studio/legacy/parity", (c) => c.json<StudioView>(s.studio.parity.run(id(c))))
    .post("/:id/studio/legacy/scan", jsonBody(ScanLegacyModuleRequest), (c) =>
      c.json<StudioView>(s.studio.legacy.scan(id(c), c.req.valid("json").module)),
    )
    .put("/:id/studio/legacy/features/:featureId", jsonBody(UpdateLegacyFeatureRequest), (c) =>
      c.json<StudioView>(
        s.studio.legacy.updateFeature(id(c), c.req.param("featureId"), c.req.valid("json")),
      ),
    )
    .put("/:id/studio/legacy/rules/:ruleId", jsonBody(UpdateLegacyRuleRequest), (c) =>
      c.json<StudioView>(
        s.studio.legacy.updateRule(id(c), c.req.param("ruleId"), c.req.valid("json")),
      ),
    )
    .post("/:id/studio/epics/:epicId/review", (c) =>
      c.json<StudioView>(s.studio.specialists.review(id(c), c.req.param("epicId"))),
    )
    .post("/:id/studio/brainstorm", jsonBody(StudioBrainstormRequest), (c) =>
      c.json<StudioView>(s.studio.brainstorms.ask(id(c), c.req.valid("json"))),
    )
    .post("/:id/studio/brainstorm/adopt", jsonBody(AdoptStudioIdeasRequest), (c) =>
      c.json<StudioView>(s.studio.brainstorms.adopt(id(c), c.req.valid("json"))),
    )
    .delete("/:id/studio/brainstorm/:targetId", (c) =>
      c.json<StudioView>(s.studio.brainstorms.clear(id(c), c.req.param("targetId"))),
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
