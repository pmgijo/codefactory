import {
  AddStudioReadSourceRequest,
  AddStudioSignalRequest,
  AddStudioSourceRequest,
  AdoptStudioIdeasRequest,
  AnswerVisionIdeaRequest,
  AskAboutStudioChangeRequest,
  CheckVisionGoalsRequest,
  ClearStudioRequest,
  ConfirmStudioBuiltRequest,
  DecideStudioChangesRequest,
  DecideStudioStoriesRequest,
  DismissStudioFindingsRequest,
  DraftGoldRequest,
  DraftStudioVisionRequest,
  DropChecklistItemRequest,
  EditStudioChangeRequest,
  type EvalsView,
  HandStudioStoriesRequest,
  type HandStudioStoriesResponse,
  ImportGoldRequest,
  ImportMappingRequest,
  KeepInFocusRequest,
  MarkEvalRequest,
  MarkStudioNewRequest,
  RecompareStudioParityRequest,
  ReconcileStudioCodebaseRequest,
  RestoreStudioScopesRequest,
  ReviewGoldRequest,
  ReviewManyMappingRequest,
  ReviewMappingRequest,
  ReworkStudioChangeRequest,
  RunEvalsRequest,
  RunStudioHomeCheckRequest,
  RunStudioScanRequest,
  SaveStudioVisionRequest,
  SayInVisionTalkRequest,
  ScanLegacyModuleRequest,
  SetStudioFocusRequest,
  SetStudioJobDialRequest,
  SetStudioScopeRequest,
  SetStudioScopesRequest,
  SetStudioStartRequest,
  SetStudioSystemRequest,
  SetStudioSystemsRequest,
  StudioBrainstormRequest,
  StudioDialJob,
  type StudioLegacyInventory,
  StudioSourcePurpose,
  type StudioView,
  UpdateLegacyFeatureRequest,
  UpdateLegacyFeaturesRequest,
  UpdateLegacyRuleRequest,
  UpdateStudioAreaRequest,
  UpdateStudioStoryRequest,
} from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { badRequest } from "../services/errors";
import { reconcileByHand, refreshMap } from "../services/studio/capability-reconcile";
import { wire } from "./studio-wire";
import { jsonBody } from "./validate";

/**
 * `/api/projects/:id/studio/...`: a project's Product Studio. Mounted under `/projects`. Every
 * route answers 404 `studio_off` while Product Studio is switched off, and every change answers
 * the whole `StudioView`.
 *
 * Vision: `vision/draft` starts the agent's draft of the vision file from a paragraph (409
 * `studio_vision_drafting` while one runs); DELETE discards it. The file itself is saved with
 * `PUT /api/projects/:id/vision`, as from the Vision tab. `vision/talk` says something in the
 * brainstorm before it (409 `studio_vision_talk_busy` while the agent answers, 400
 * `studio_vision_talk_full`); `vision/talk/ideas/:ideaId` answers a suggestion (404
 * `studio_vision_idea`); `vision/talk/draft` drafts the file from it (400
 * `studio_vision_talk_empty`); DELETE starts over. `vision/check` says which goals are too
 * general to check (409 `studio_vision_checking`, 400 `studio_vision_no_goals`).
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
 * Current app: a source of kind `legacy` with a website's address is read page by page into the
 * modernisation checklist (409 `studio_site_exists`, `studio_site_running`);
 * `current-app/compare` checks it against the code (404 `studio_no_site`, 409
 * `studio_codebase_needed`); `current-app/items/:id` leaves an item out or brings it back (404
 * `studio_checklist_not_found`). `start` keeps what the project is.
 *
 * Areas: `areas` outlines the code and finds the areas and apps to work through (409
 * `studio_areas_running`); `areas/:areaId` changes one (404 `studio_area_not_found`, 400
 * `studio_area_folder`), `areas/:areaId/analyse` reads it on both sides, compares them and finds
 * its gaps (409 `studio_busy`). `legacy/systems` says whether a system the legacy app calls
 * changes too.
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
  const off = async (_c: unknown, next: () => Promise<void>) => {
    s.studio.assertOn();
    await next();
  };
  return (
    new Hono()
      .use("/:id/studio", off)
      .use("/:id/studio/*", off)
      .get("/:id/studio", (c) => c.json<StudioView>(wire(s.studio.view(id(c)))))
      .put("/:id/studio/start", jsonBody(SetStudioStartRequest), (c) =>
        c.json<StudioView>(wire(s.studio.setStart(id(c), c.req.valid("json").start))),
      )
      .post("/:id/studio/current-app/compare", (c) =>
        c.json<StudioView>(wire(s.studio.currentApp.compare(id(c)))),
      )
      .put("/:id/studio/current-app/items/:itemId", jsonBody(DropChecklistItemRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.currentApp.drop(id(c), c.req.param("itemId"), c.req.valid("json").dropped)),
        ),
      )
      .put("/:id/studio/vision", jsonBody(SaveStudioVisionRequest), (c) =>
        c.json<StudioView>(wire(s.studio.vision.save(id(c), c.req.valid("json").contents))),
      )
      .post("/:id/studio/vision/undo", (c) =>
        c.json<StudioView>(wire(s.studio.vision.undoSave(id(c)))),
      )
      .post("/:id/studio/vision/draft", jsonBody(DraftStudioVisionRequest), (c) =>
        c.json<StudioView>(wire(s.studio.vision.draft(id(c), c.req.valid("json").paragraph))),
      )
      .delete("/:id/studio/vision/draft", (c) =>
        c.json<StudioView>(wire(s.studio.vision.discard(id(c)))),
      )
      .post("/:id/studio/vision/talk", jsonBody(SayInVisionTalkRequest), (c) =>
        c.json<StudioView>(wire(s.studio.visionTalk.say(id(c), c.req.valid("json").text))),
      )
      .delete("/:id/studio/vision/talk", (c) =>
        c.json<StudioView>(wire(s.studio.visionTalk.clear(id(c)))),
      )
      .post("/:id/studio/vision/talk/draft", (c) =>
        c.json<StudioView>(wire(s.studio.vision.draftFromTalk(id(c)))),
      )
      .put("/:id/studio/vision/talk/ideas/:ideaId", jsonBody(AnswerVisionIdeaRequest), (c) =>
        c.json<StudioView>(
          wire(
            s.studio.visionTalk.answer(id(c), c.req.param("ideaId"), c.req.valid("json").answer),
          ),
        ),
      )
      .post("/:id/studio/vision/check", jsonBody(CheckVisionGoalsRequest), (c) =>
        c.json<StudioView>(wire(s.studio.goalCheck.start(id(c), c.req.valid("json").contents))),
      )
      .post("/:id/studio/sources", jsonBody(AddStudioSourceRequest), async (c) =>
        c.json<StudioView>(wire(await s.studio.scans.addSource(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/sources/read", jsonBody(AddStudioReadSourceRequest), async (c) =>
        c.json<StudioView>(wire(await s.studio.scans.addReadSource(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/sources/:sourceId/purpose", jsonBody(StudioSourcePurpose), (c) =>
        c.json<StudioView>(
          wire(s.studio.scans.setPurpose(id(c), c.req.param("sourceId"), c.req.valid("json"))),
        ),
      )
      .delete("/:id/studio/sources/:sourceId", (c) =>
        c.json<StudioView>(wire(s.studio.scans.removeSource(id(c), c.req.param("sourceId")))),
      )
      .post("/:id/studio/signals", jsonBody(AddStudioSignalRequest), (c) =>
        c.json<StudioView>(wire(s.studio.signals.addSignal(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/signals/check", (c) =>
        c.json<StudioView>(wire(s.studio.signals.check(id(c)))),
      )
      .post("/:id/studio/signals/:signalId/draft", (c) =>
        c.json<StudioView>(wire(s.studio.signals.draft(id(c), c.req.param("signalId")))),
      )
      .delete("/:id/studio/signals/:signalId", (c) =>
        c.json<StudioView>(wire(s.studio.signals.dismiss(id(c), c.req.param("signalId")))),
      )
      .post("/:id/studio/scans", jsonBody(RunStudioScanRequest), (c) =>
        c.json<StudioView>(
          wire(
            s.studio.synthesis.run(
              id(c),
              c.req.valid("json").focus,
              c.req.valid("json").capabilityId,
              c.req.valid("json").resume,
            ),
          ),
        ),
      )
      .post("/:id/studio/scans/:runId/cancel", (c) =>
        c.json<StudioView>(wire(s.studio.synthesis.cancel(id(c), c.req.param("runId")))),
      )
      .post("/:id/studio/codebase", (c) => c.json<StudioView>(wire(s.studio.codebase.index(id(c)))))
      // The map put in line with the read as it is, with no read, matching or agent.
      .post("/:id/studio/map/refresh", (c) => c.json<StudioView>(wire(refreshMap(s.studio, id(c)))))
      // Decisions on read capabilities that share a name, given by hand (no button).
      .post("/:id/studio/codebase/reconcile", jsonBody(ReconcileStudioCodebaseRequest), (c) =>
        c.json<StudioView>(wire(reconcileByHand(s.studio, id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/clear", jsonBody(ClearStudioRequest), (c) =>
        c.json<StudioView>(wire(s.studio.clear(id(c), c.req.valid("json").what))),
      )
      .post("/:id/studio/findings/dismiss", jsonBody(DismissStudioFindingsRequest), (c) =>
        c.json<StudioView>(wire(s.studio.dismiss(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/changes/decide", jsonBody(DecideStudioChangesRequest), (c) =>
        c.json<StudioView>(wire(s.studio.review.decide(id(c), c.req.valid("json")))),
      )
      // A story for each gap accepted earlier with none (409-free: 400 when every one has one).
      .post("/:id/studio/changes/draft-stories", (c) =>
        c.json<StudioView>(wire(s.studio.review.draftAccepted(id(c)))),
      )
      .post("/:id/studio/changes/:changeId/edit", jsonBody(EditStudioChangeRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.rework.edit(id(c), c.req.param("changeId"), c.req.valid("json"))),
        ),
      )
      .post("/:id/studio/changes/:changeId/rework", jsonBody(ReworkStudioChangeRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.rework.rework(id(c), c.req.param("changeId"), c.req.valid("json").note)),
        ),
      )
      .post("/:id/studio/changes/:changeId/ask", jsonBody(AskAboutStudioChangeRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.explain.ask(id(c), c.req.param("changeId"), c.req.valid("json").question)),
        ),
      )
      .delete("/:id/studio/changes/:changeId/rework", (c) =>
        c.json<StudioView>(wire(s.studio.rework.cancel(id(c), c.req.param("changeId")))),
      )
      .post("/:id/studio/sources/:sourceId/evidence", (c) =>
        c.json<StudioView>(wire(s.studio.evidence.read(id(c), c.req.param("sourceId")))),
      )
      .post("/:id/studio/areas", (c) => c.json<StudioView>(wire(s.studio.areas.find(id(c)))))
      .put("/:id/studio/areas/:areaId", jsonBody(UpdateStudioAreaRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.areas.change(id(c), c.req.param("areaId"), c.req.valid("json"))),
        ),
      )
      .post("/:id/studio/areas/:areaId/analyse", (c) =>
        c.json<StudioView>(wire(s.studio.areas.analyse(id(c), c.req.param("areaId")))),
      )
      .post("/:id/studio/legacy/home-check", jsonBody(RunStudioHomeCheckRequest), (c) => {
        s.studio.home.run(id(c), c.req.valid("json").featureIds);
        return c.json<StudioView>(wire(s.studio.view(id(c))));
      })
      .post("/:id/studio/legacy/keep-in-focus", jsonBody(KeepInFocusRequest), (c) => {
        s.studio.home.keep(id(c), c.req.valid("json").featureIds);
        return c.json<StudioView>(wire(s.studio.view(id(c))));
      })
      .put("/:id/studio/legacy/systems/many", jsonBody(SetStudioSystemsRequest), (c) =>
        c.json<StudioView>(wire(s.studio.legacy.setSystems(id(c), c.req.valid("json")))),
      )
      .put("/:id/studio/legacy/systems", jsonBody(SetStudioSystemRequest), (c) => {
        const { system, changed } = c.req.valid("json");
        return c.json<StudioView>(wire(s.studio.legacy.setSystem(id(c), system, changed)));
      })
      .post("/:id/studio/built/confirm", jsonBody(ConfirmStudioBuiltRequest), (c) =>
        c.json<StudioView>(wire(s.studio.built.confirm(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/capabilities/new", jsonBody(MarkStudioNewRequest), (c) =>
        c.json<StudioView>(wire(s.studio.built.markNew(id(c), c.req.valid("json")))),
      )
      .put("/:id/studio/focus", jsonBody(SetStudioFocusRequest), (c) =>
        c.json<StudioView>(wire(s.studio.scope.setFocus(id(c), c.req.valid("json")))),
      )
      .put("/:id/studio/scope", jsonBody(SetStudioScopeRequest), (c) =>
        c.json<StudioView>(wire(s.studio.scope.setScope(id(c), c.req.valid("json")))),
      )
      .put("/:id/studio/scopes/restore", jsonBody(RestoreStudioScopesRequest), (c) =>
        c.json<StudioView>(wire(s.studio.scope.restoreScopes(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/scopes/keep", (c) =>
        c.json<StudioView>(wire(s.studio.scope.keepGuesses(id(c)))),
      )
      // Tag again, with the latest rules, everything the person hasn't confirmed.
      .post("/:id/studio/scopes/retag", (c) =>
        c.json<StudioView>(wire(s.studio.scope.retag(id(c)))),
      )
      .put("/:id/studio/scopes", jsonBody(SetStudioScopesRequest), (c) =>
        c.json<StudioView>(wire(s.studio.scope.setScopes(id(c), c.req.valid("json")))),
      )
      .get("/:id/studio/legacy/inventory", (c) =>
        c.json<StudioLegacyInventory>(s.studio.legacy.inventory(id(c))),
      )
      .post("/:id/studio/legacy/map", (c) =>
        c.json<StudioView>(wire(s.studio.legacy.mapAll(id(c)))),
      )
      .post("/:id/studio/legacy/parity", (c) =>
        c.json<StudioView>(wire(s.studio.parity.run(id(c)))),
      )
      // Retry asks only the capabilities with a failed check; the rest wait for the next compare.
      .post("/:id/studio/legacy/parity/retry", (c) =>
        c.json<StudioView>(wire(s.studio.parity.run(id(c), null, true))),
      )
      .post("/:id/studio/legacy/parity/recompare", jsonBody(RecompareStudioParityRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.parity.run(id(c), c.req.valid("json").capabilityId ?? "all")),
        ),
      )
      .post("/:id/studio/legacy/parity/stop", (c) =>
        c.json<StudioView>(wire(s.studio.parity.stop(id(c)))),
      )
      // A long job's widget: pieces side by side and the providers its calls are spread over; a
      // running job follows it at once.
      .put("/:id/studio/dials/:job", jsonBody(SetStudioJobDialRequest), (c) => {
        const job = StudioDialJob.safeParse(c.req.param("job"));
        if (!job.success) throw badRequest("Unknown job", "studio_dial_job");
        s.studio.dials.set(id(c), job.data, c.req.valid("json"));
        return c.json<StudioView>(wire(s.studio.view(id(c))));
      })
      // Evals: how often the agent steps' saved results are right, checked against the code.
      .get("/:id/studio/evals", (c) => c.json<EvalsView>(s.evals.view(id(c))))
      .post("/:id/studio/evals", jsonBody(RunEvalsRequest), (c) =>
        c.json<EvalsView>(s.evals.run(id(c), c.req.valid("json").check)),
      )
      .post("/:id/studio/evals/mark", jsonBody(MarkEvalRequest), (c) =>
        c.json<EvalsView>(s.evals.mark(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/evals/gold", jsonBody(DraftGoldRequest), (c) =>
        c.json<EvalsView>(s.evals.draftGold(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/evals/gold/review", jsonBody(ReviewGoldRequest), (c) =>
        c.json<EvalsView>(s.evals.reviewGold(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/evals/gold/import", jsonBody(ImportGoldRequest), (c) =>
        c.json<EvalsView>(s.evals.importGold(id(c), c.req.valid("json"))),
      )
      // The feature-to-capability ground truth: imported drafts, reviewed one or many at a time.
      .post("/:id/studio/evals/mapping/import", jsonBody(ImportMappingRequest), (c) =>
        c.json<EvalsView>(s.evals.importMapping(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/evals/mapping/review", jsonBody(ReviewMappingRequest), (c) =>
        c.json<EvalsView>(s.evals.reviewMapping(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/evals/mapping/confirm", jsonBody(ReviewManyMappingRequest), (c) =>
        c.json<EvalsView>(s.evals.confirmMapping(id(c), c.req.valid("json"))),
      )
      .post("/:id/studio/legacy/scan", jsonBody(ScanLegacyModuleRequest), (c) =>
        c.json<StudioView>(wire(s.studio.legacy.scan(id(c), c.req.valid("json").module))),
      )
      .put("/:id/studio/legacy/features", jsonBody(UpdateLegacyFeaturesRequest), (c) =>
        c.json<StudioView>(wire(s.studio.legacy.updateFeatures(id(c), c.req.valid("json")))),
      )
      .put("/:id/studio/legacy/features/:featureId", jsonBody(UpdateLegacyFeatureRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.legacy.updateFeature(id(c), c.req.param("featureId"), c.req.valid("json"))),
        ),
      )
      .put("/:id/studio/legacy/rules/:ruleId", jsonBody(UpdateLegacyRuleRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.legacy.updateRule(id(c), c.req.param("ruleId"), c.req.valid("json"))),
        ),
      )
      .post("/:id/studio/epics/:epicId/review", (c) =>
        c.json<StudioView>(wire(s.studio.specialists.review(id(c), c.req.param("epicId")))),
      )
      .post("/:id/studio/brainstorm", jsonBody(StudioBrainstormRequest), (c) =>
        c.json<StudioView>(wire(s.studio.brainstorms.ask(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/brainstorm/adopt", jsonBody(AdoptStudioIdeasRequest), (c) =>
        c.json<StudioView>(wire(s.studio.brainstorms.adopt(id(c), c.req.valid("json")))),
      )
      .delete("/:id/studio/brainstorm/:targetId", (c) =>
        c.json<StudioView>(wire(s.studio.brainstorms.clear(id(c), c.req.param("targetId")))),
      )
      .put("/:id/studio/stories/:storyId", jsonBody(UpdateStudioStoryRequest), (c) =>
        c.json<StudioView>(
          wire(s.studio.stories.update(id(c), c.req.param("storyId"), c.req.valid("json"))),
        ),
      )
      .post("/:id/studio/stories/decide", jsonBody(DecideStudioStoriesRequest), (c) =>
        c.json<StudioView>(wire(s.studio.stories.decide(id(c), c.req.valid("json")))),
      )
      .post("/:id/studio/stories/hand", jsonBody(HandStudioStoriesRequest), async (c) => {
        const res = await s.studio.handoffWork.hand(id(c), c.req.valid("json").storyIds);
        return c.json<HandStudioStoriesResponse>({ ...res, view: wire(res.view) });
      })
  );
}
