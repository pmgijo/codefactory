import {
  type AddBriefSourceRequest,
  type AddStudioSignalRequest,
  type AddStudioSourceRequest,
  type AdoptStudioIdeasRequest,
  type ConfirmStudioBuiltRequest,
  type DecideStudioChangesRequest,
  type DecideStudioStoriesRequest,
  type DraftGoldRequest,
  type EditStudioChangeRequest,
  EvalsView,
  HandStudioStoriesResponse,
  type ImportGoldRequest,
  type MarkEvalRequest,
  type MarkStudioNewRequest,
  type RestoreStudioScopesRequest,
  type ReviewGoldRequest,
  type ReviewManyMappingRequest,
  type ReviewMappingRequest,
  type SetStudioFocusRequest,
  type SetStudioScopeRequest,
  type SetStudioScopesRequest,
  type SetStudioSystemsRequest,
  type StudioBrainstormRequest,
  type StudioDialJob,
  type StudioJobDial,
  StudioLegacyInventory,
  type StudioSourcePurpose,
  type StudioStart,
  StudioView,
  type StudioVisionIdeaAnswer,
  type UpdateLegacyFeatureRequest,
  type UpdateLegacyFeaturesRequest,
  type UpdateLegacyRuleRequest,
  type UpdateStudioAreaRequest,
  type UpdateStudioStoryRequest,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/studio`: a project's Product Studio. Every change answers with the whole
 * view.
 */
export interface StudioApi {
  view(projectId: string): Promise<StudioView>;
  /** The old app's inventory and its version; the view leaves it out over HTTP. */
  legacyInventory(projectId: string): Promise<StudioLegacyInventory>;
  /**
   * Start the agent's draft of the vision file from a paragraph; 409 `studio_vision_drafting`
   * while one runs. The file is saved with `factory.saveVision`, then the draft discarded.
   */
  draftVision(projectId: string, paragraph: string): Promise<StudioView>;
  discardVision(projectId: string): Promise<StudioView>;
  /** Say something in the brainstorm before the vision; 409 while the agent still answers. */
  sayInVision(projectId: string, text: string): Promise<StudioView>;
  answerVisionIdea(
    projectId: string,
    ideaId: string,
    answer: StudioVisionIdeaAnswer,
  ): Promise<StudioView>;
  /** Draft the vision file from the brainstorm, like `draftVision`. */
  draftVisionFromTalk(projectId: string): Promise<StudioView>;
  clearVisionTalk(projectId: string): Promise<StudioView>;
  /** Check which goals of this Markdown are too general; the result is in the view's record. */
  checkVisionGoals(projectId: string, contents: string): Promise<StudioView>;
  /** 400 `studio_source_outside`, `studio_source_missing`, `studio_source_kind`; 409 duplicate. */
  addSource(
    projectId: string,
    req: Omit<AddStudioSourceRequest, "use" | "useNote"> & Partial<StudioSourcePurpose>,
  ): Promise<StudioView>;
  /**
   * Read a meeting, chat, email, document, public link or Teams meeting or chat (the request and
   * errors of a requirements brief's source), kept for scans to read.
   */
  addReadSource(
    projectId: string,
    req: AddBriefSourceRequest & Partial<StudioSourcePurpose>,
  ): Promise<StudioView>;
  /** Say what a source is for; it is read again for that. */
  setSourcePurpose(
    projectId: string,
    sourceId: string,
    purpose: StudioSourcePurpose,
  ): Promise<StudioView>;
  removeSource(projectId: string, sourceId: string): Promise<StudioView>;
  /**
   * Start a synthesis (`focus` empty for the whole product), or with `capabilityId` break one
   * capability down; 409 `studio_scan_running`.
   */
  runScan(projectId: string, focus: string, capabilityId?: string | null): Promise<StudioView>;
  /** Carry a stopped run on from the last step it finished, as a new run. */
  resumeScan(projectId: string, runId: string): Promise<StudioView>;
  /** Stop a running synthesis; what it finished is kept for Resume. */
  cancelScan(projectId: string, runId: string): Promise<StudioView>;
  /** Outline the code and find the areas and apps to work through; 409 while it runs. */
  findAreas(projectId: string): Promise<StudioView>;
  /** Change an area's name or folders. */
  updateArea(projectId: string, areaId: string, req: UpdateStudioAreaRequest): Promise<StudioView>;
  /** Read one area on both sides, compare them and find its gaps; 409 `studio_busy`. */
  analyseArea(projectId: string, areaId: string): Promise<StudioView>;
  /** Say whether a system the old app calls changes too. */
  setSystem(projectId: string, system: string, changed: boolean): Promise<StudioView>;
  /** Have the agents place old features now: some, or every one without a home. */
  runHomeCheck(projectId: string, featureIds: string[]): Promise<StudioView>;
  /** Bring old features the agents set aside as outside the focus back in. */
  keepInFocus(projectId: string, featureIds: string[]): Promise<StudioView>;
  /** Save the vision from Studio, on this computer only; refused if it would leave no sections. */
  saveVision(projectId: string, contents: string): Promise<StudioView>;
  /** Put back the vision as it was before the last save from Studio. */
  undoVisionSave(projectId: string): Promise<StudioView>;
  /** Say what becomes of many systems the old app calls at once. */
  setSystems(projectId: string, req: SetStudioSystemsRequest): Promise<StudioView>;
  /** Map the current state of the code (only units that changed); 409 while it runs. */
  mapCodebase(projectId: string): Promise<StudioView>;
  /** Say what the project is: new, improving this app, or modernising a current one. */
  setStart(projectId: string, start: StudioStart): Promise<StudioView>;
  /** Check the old app's checklist against the code; 409 `studio_codebase_needed`. */
  compareCurrentApp(projectId: string): Promise<StudioView>;
  /** Leave a checklist item out of the new app, or bring it back. */
  dropChecklistItem(projectId: string, itemId: string, dropped: boolean): Promise<StudioView>;
  /** Clear Studio's data for the project: everything, or only the current-state map. */
  clearStudio(projectId: string, what: "all" | "code"): Promise<StudioView>;
  /** Dismiss findings so synthesis leaves them out, or restore them. */
  dismissFindings(projectId: string, ids: string[], dismissed: boolean): Promise<StudioView>;
  /** Read a source into evidence again. */
  readEvidence(projectId: string, sourceId: string): Promise<StudioView>;
  /** Accept or reject changes a synthesis proposed; 400 `studio_change_not_found`. */
  decideChanges(projectId: string, req: DecideStudioChangesRequest): Promise<StudioView>;
  /** Edit what a waiting change becomes; with `accept`, apply it as edited. */
  editChange(
    projectId: string,
    changeId: string,
    req: EditStudioChangeRequest,
  ): Promise<StudioView>;
  /** Send one waiting change back to the panel with a note; 409 `studio_rework_running`. */
  reworkChange(projectId: string, changeId: string, note: string): Promise<StudioView>;
  /** Ask what a waiting change means; decides nothing. 409 `studio_ask_running`. */
  askAboutChange(projectId: string, changeId: string, question: string): Promise<StudioView>;
  /** Stop waiting for a change's rework. */
  cancelRework(projectId: string, changeId: string): Promise<StudioView>;
  /** Add an audit finding, incident, feedback or metric as a change signal. */
  addSignal(projectId: string, req: AddStudioSignalRequest): Promise<StudioView>;
  /** Read the sources again for changed clauses; 409 `studio_watch_running`. */
  checkSignals(projectId: string): Promise<StudioView>;
  /** Draft a change proposal from a signal. */
  draftSignal(projectId: string, signalId: string): Promise<StudioView>;
  dismissSignal(projectId: string, signalId: string): Promise<StudioView>;
  /** Edit or decide on a story; 409 `studio_story_handed`. */
  updateStory(
    projectId: string,
    storyId: string,
    req: UpdateStudioStoryRequest,
  ): Promise<StudioView>;
  decideStories(projectId: string, req: DecideStudioStoriesRequest): Promise<StudioView>;
  /** The person's word on capabilities the code calls built. */
  confirmBuilt(projectId: string, req: ConfirmStudioBuiltRequest): Promise<StudioView>;
  /** Say capabilities are new in this app, with nothing like them in the old app, or take it back. */
  markNew(projectId: string, req: MarkStudioNewRequest): Promise<StudioView>;
  /** Set the project's focus (such as "Home loan top-up"), or clear it to see everything. */
  setFocus(projectId: string, req: SetStudioFocusRequest): Promise<StudioView>;
  /** The person's word on what an old feature or a capability serves. */
  setScope(projectId: string, req: SetStudioScopeRequest): Promise<StudioView>;
  /** The person's word on many tags at once. */
  setScopes(projectId: string, req: SetStudioScopesRequest): Promise<StudioView>;
  /** Keep the agents' tags as they are, so checking them is no longer a step. */
  keepTagGuesses(projectId: string): Promise<StudioView>;
  /** Put old features' tags back as they were: the undo of a tap. */
  restoreScopes(projectId: string, req: RestoreStudioScopesRequest): Promise<StudioView>;
  /** Map every legacy module that changed, a few at a time; 409 while a mapping runs. */
  mapLegacy(projectId: string): Promise<StudioView>;
  /** Compare each capability the legacy features map to with the new code; 409 while it runs. */
  runParity(projectId: string): Promise<StudioView>;
  /** Ask again only the compare checks that couldn't finish; 409 while a compare runs. */
  retryParity(projectId: string): Promise<StudioView>;
  /** Compare one capability (or all, with null) again, asking even where answers are saved. */
  recompareParity(projectId: string, capabilityId: string | null): Promise<StudioView>;
  /** Stop the compare running: what finished stays, the rest goes back as it was. */
  stopParity(projectId: string): Promise<StudioView>;
  /** A long job's widget: pieces side by side and the providers its calls are spread over. */
  setJobDial(projectId: string, job: StudioDialJob, req: StudioJobDial): Promise<StudioView>;
  /** Scan one legacy module; 409 `studio_legacy_scanning` while it runs. */
  scanLegacy(projectId: string, module: string): Promise<StudioView>;
  updateLegacyFeature(
    projectId: string,
    featureId: string,
    req: UpdateLegacyFeatureRequest,
  ): Promise<StudioView>;
  /** The person's call on many old features at once. */
  updateLegacyFeatures(projectId: string, req: UpdateLegacyFeaturesRequest): Promise<StudioView>;
  updateLegacyRule(
    projectId: string,
    ruleId: string,
    req: UpdateLegacyRuleRequest,
  ): Promise<StudioView>;
  /** Ask the specialists to review an epic; 409 `studio_review_running` while they do. */
  reviewEpic(projectId: string, epicId: string): Promise<StudioView>;
  /** Ask about a capability or epic; 409 `studio_brainstorm_busy` while the agent answers. */
  brainstorm(projectId: string, req: StudioBrainstormRequest): Promise<StudioView>;
  /** Add a round's ideas as proposed stories. */
  adoptIdeas(projectId: string, req: AdoptStudioIdeasRequest): Promise<StudioView>;
  clearBrainstorm(projectId: string, targetId: string): Promise<StudioView>;
  /** One GitHub issue per accepted story, for the factory; 409 `studio_handoff_unavailable`. */
  handStories(projectId: string, storyIds: string[]): Promise<HandStudioStoriesResponse>;
  /** Tag again, with the latest rules, what the person hasn't confirmed; 409 while tagging runs. */
  retagScopes(projectId: string): Promise<StudioView>;
  /** Draft a proposed story for each gap accepted earlier that has none. */
  draftGapStories(projectId: string): Promise<StudioView>;
  /** The project's evals: runs of the checks of the agent steps' saved results. */
  evals(projectId: string): Promise<EvalsView>;
  /** Start an eval run; 409 `evals_running` while one runs. */
  /** Start an eval run: every check, or only `check`. */
  runEvals(projectId: string, check?: string | null): Promise<EvalsView>;
  /** The person's right/wrong on one result of an audit. */
  markEval(projectId: string, req: MarkEvalRequest): Promise<EvalsView>;
  /** Draft a ground truth for some capabilities; 409 while one is drafted. */
  draftGold(projectId: string, req: DraftGoldRequest): Promise<EvalsView>;
  /** The person's review of one drafted ground truth item. */
  reviewGold(projectId: string, req: ReviewGoldRequest): Promise<EvalsView>;
  /** Load agent-drafted verdicts as unreviewed ground truth items. */
  importGold(projectId: string, req: ImportGoldRequest): Promise<EvalsView>;
  /** The person's review of one feature's drafted capability. */
  reviewMapping(projectId: string, req: ReviewMappingRequest): Promise<EvalsView>;
  /** Mark many drafted capabilities right at once. */
  confirmMapping(projectId: string, req: ReviewManyMappingRequest): Promise<EvalsView>;
}

const enc = encodeURIComponent;
const asView = (v: unknown) => StudioView.parse(v);
const asEvals = (v: unknown) => EvalsView.parse(v);

export function httpStudioApi(http: Fetcher): StudioApi {
  const { get, post, call } = http;
  const base = (id: string) => `/projects/${enc(id)}/studio`;
  return {
    view: (id) => get(base(id), asView),
    legacyInventory: (id) =>
      get(`${base(id)}/legacy/inventory`, (v) => StudioLegacyInventory.parse(v)),
    draftVision: (id, paragraph) => post(`${base(id)}/vision/draft`, { paragraph }, asView),
    discardVision: (id) => call("DELETE", `${base(id)}/vision/draft`, undefined, asView),
    sayInVision: (id, text) => post(`${base(id)}/vision/talk`, { text }, asView),
    answerVisionIdea: (id, ideaId, answer) =>
      call(
        "PUT",
        `${base(id)}/vision/talk/ideas/${encodeURIComponent(ideaId)}`,
        { answer },
        asView,
      ),
    draftVisionFromTalk: (id) => post(`${base(id)}/vision/talk/draft`, {}, asView),
    clearVisionTalk: (id) => call("DELETE", `${base(id)}/vision/talk`, undefined, asView),
    checkVisionGoals: (id, contents) => post(`${base(id)}/vision/check`, { contents }, asView),
    addSource: (id, req) => post(`${base(id)}/sources`, req, asView),
    setSourcePurpose: (id, s, purpose) =>
      post(`${base(id)}/sources/${enc(s)}/purpose`, purpose, asView),
    addReadSource: (id, req) => post(`${base(id)}/sources/read`, req, asView),
    removeSource: (id, s) => call("DELETE", `${base(id)}/sources/${enc(s)}`, undefined, asView),
    runScan: (id, focus, capabilityId = null) =>
      post(`${base(id)}/scans`, { focus, capabilityId }, asView),
    resumeScan: (id, runId) => post(`${base(id)}/scans`, { resume: runId }, asView),
    cancelScan: (id, runId) => post(`${base(id)}/scans/${enc(runId)}/cancel`, {}, asView),
    findAreas: (id) => post(`${base(id)}/areas`, {}, asView),
    updateArea: (id, a, req) => call("PUT", `${base(id)}/areas/${enc(a)}`, req, asView),
    analyseArea: (id, a) => post(`${base(id)}/areas/${enc(a)}/analyse`, {}, asView),
    saveVision: (id, contents) => call("PUT", `${base(id)}/vision`, { contents }, asView),
    undoVisionSave: (id) => post(`${base(id)}/vision/undo`, {}, asView),
    runHomeCheck: (id, featureIds) => post(`${base(id)}/legacy/home-check`, { featureIds }, asView),
    keepInFocus: (id, featureIds) =>
      post(`${base(id)}/legacy/keep-in-focus`, { featureIds }, asView),
    setSystems: (id, req) => call("PUT", `${base(id)}/legacy/systems/many`, req, asView),
    setSystem: (id, system, changed) =>
      call("PUT", `${base(id)}/legacy/systems`, { system, changed }, asView),
    mapCodebase: (id) => post(`${base(id)}/codebase`, {}, asView),
    setStart: (id, start) => call("PUT", `${base(id)}/start`, { start }, asView),
    compareCurrentApp: (id) => post(`${base(id)}/current-app/compare`, {}, asView),
    dropChecklistItem: (id, item, dropped) =>
      call("PUT", `${base(id)}/current-app/items/${enc(item)}`, { dropped }, asView),
    clearStudio: (id, what) => post(`${base(id)}/clear`, { what }, asView),
    dismissFindings: (id, ids, dismissed) =>
      post(`${base(id)}/findings/dismiss`, { ids, dismissed }, asView),
    readEvidence: (id, s) => post(`${base(id)}/sources/${enc(s)}/evidence`, {}, asView),
    decideChanges: (id, req) => post(`${base(id)}/changes/decide`, req, asView),
    editChange: (id, c, req) => post(`${base(id)}/changes/${enc(c)}/edit`, req, asView),
    reworkChange: (id, c, note) => post(`${base(id)}/changes/${enc(c)}/rework`, { note }, asView),
    askAboutChange: (id, c, question) =>
      post(`${base(id)}/changes/${enc(c)}/ask`, { question }, asView),
    cancelRework: (id, c) =>
      call("DELETE", `${base(id)}/changes/${enc(c)}/rework`, undefined, asView),
    addSignal: (id, req) => post(`${base(id)}/signals`, req, asView),
    checkSignals: (id) => post(`${base(id)}/signals/check`, {}, asView),
    draftSignal: (id, g) => post(`${base(id)}/signals/${enc(g)}/draft`, {}, asView),
    dismissSignal: (id, g) => call("DELETE", `${base(id)}/signals/${enc(g)}`, undefined, asView),
    updateStory: (id, s, req) => call("PUT", `${base(id)}/stories/${enc(s)}`, req, asView),
    decideStories: (id, req) => post(`${base(id)}/stories/decide`, req, asView),
    confirmBuilt: (id, req) => post(`${base(id)}/built/confirm`, req, asView),
    markNew: (id, req) => post(`${base(id)}/capabilities/new`, req, asView),
    setFocus: (id, req) => call("PUT", `${base(id)}/focus`, req, asView),
    setScope: (id, req) => call("PUT", `${base(id)}/scope`, req, asView),
    setScopes: (id, req) => call("PUT", `${base(id)}/scopes`, req, asView),
    keepTagGuesses: (id) => post(`${base(id)}/scopes/keep`, {}, asView),
    restoreScopes: (id, req) => call("PUT", `${base(id)}/scopes/restore`, req, asView),
    mapLegacy: (id) => post(`${base(id)}/legacy/map`, {}, asView),
    runParity: (id) => post(`${base(id)}/legacy/parity`, {}, asView),
    retryParity: (id) => post(`${base(id)}/legacy/parity/retry`, {}, asView),
    stopParity: (id) => post(`${base(id)}/legacy/parity/stop`, {}, asView),
    setJobDial: (id, job, req) => call("PUT", `${base(id)}/dials/${enc(job)}`, req, asView),
    recompareParity: (id, capabilityId) =>
      post(`${base(id)}/legacy/parity/recompare`, { capabilityId }, asView),
    scanLegacy: (id, module) => post(`${base(id)}/legacy/scan`, { module }, asView),
    updateLegacyFeature: (id, f, req) =>
      call("PUT", `${base(id)}/legacy/features/${enc(f)}`, req, asView),
    updateLegacyFeatures: (id, req) => call("PUT", `${base(id)}/legacy/features`, req, asView),
    updateLegacyRule: (id, r, req) =>
      call("PUT", `${base(id)}/legacy/rules/${enc(r)}`, req, asView),
    reviewEpic: (id, epicId) => post(`${base(id)}/epics/${enc(epicId)}/review`, {}, asView),
    brainstorm: (id, req) => post(`${base(id)}/brainstorm`, req, asView),
    adoptIdeas: (id, req) => post(`${base(id)}/brainstorm/adopt`, req, asView),
    clearBrainstorm: (id, t) =>
      call("DELETE", `${base(id)}/brainstorm/${enc(t)}`, undefined, asView),
    handStories: (id, storyIds) =>
      post(`${base(id)}/stories/hand`, { storyIds }, (v) => HandStudioStoriesResponse.parse(v)),
    draftGapStories: (id) => post(`${base(id)}/changes/draft-stories`, {}, asView),
    retagScopes: (id) => post(`${base(id)}/scopes/retag`, {}, asView),
    evals: (id) => get(`${base(id)}/evals`, asEvals),
    runEvals: (id, check = null) => post(`${base(id)}/evals`, { check }, asEvals),
    markEval: (id, req) => post(`${base(id)}/evals/mark`, req, asEvals),
    draftGold: (id, req) => post(`${base(id)}/evals/gold`, req, asEvals),
    reviewGold: (id, req) => post(`${base(id)}/evals/gold/review`, req, asEvals),
    importGold: (id, req) => post(`${base(id)}/evals/gold/import`, req, asEvals),
    reviewMapping: (id, req) => post(`${base(id)}/evals/mapping/review`, req, asEvals),
    confirmMapping: (id, req) => post(`${base(id)}/evals/mapping/confirm`, req, asEvals),
  };
}
