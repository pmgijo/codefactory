import {
  type AddStudioSourceRequest,
  type DecideStudioStoriesRequest,
  HandStudioStoriesResponse,
  type SaveStudioVisionRequest,
  StudioView,
  type UpdateStudioStoryRequest,
} from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/studio`: a project's Product Studio. Every change answers with the whole
 * view. 404 `studio_off` while the server runs without `CODEFACTORY_PRODUCT_STUDIO=1`.
 */
export interface StudioApi {
  view(projectId: string): Promise<StudioView>;
  /** Start the agent's draft from a paragraph; 409 `studio_vision_drafting` while one runs. */
  draftVision(projectId: string, paragraph: string): Promise<StudioView>;
  saveVision(projectId: string, req: SaveStudioVisionRequest): Promise<StudioView>;
  discardVision(projectId: string): Promise<StudioView>;
  /** A new draft from the vision in force. */
  editVision(projectId: string): Promise<StudioView>;
  /** 409 `studio_no_draft`, `studio_vision_incomplete`. */
  approveVision(projectId: string): Promise<StudioView>;
  /** 400 `studio_source_outside`, `studio_source_missing`, `studio_source_kind`; 409 duplicate. */
  addSource(projectId: string, req: AddStudioSourceRequest): Promise<StudioView>;
  removeSource(projectId: string, sourceId: string): Promise<StudioView>;
  /** Start a scan (`focus` empty for the whole product); 409 `studio_scan_running`. */
  runScan(projectId: string, focus: string): Promise<StudioView>;
  /** Edit or decide on a story; 409 `studio_story_handed`. */
  updateStory(
    projectId: string,
    storyId: string,
    req: UpdateStudioStoryRequest,
  ): Promise<StudioView>;
  decideStories(projectId: string, req: DecideStudioStoriesRequest): Promise<StudioView>;
  /** One GitHub issue per accepted story, for the factory; 409 `studio_handoff_unavailable`. */
  handStories(projectId: string, storyIds: string[]): Promise<HandStudioStoriesResponse>;
}

const enc = encodeURIComponent;
const asView = (v: unknown) => StudioView.parse(v);

export function httpStudioApi(http: Fetcher): StudioApi {
  const { get, post, call } = http;
  const base = (id: string) => `/projects/${enc(id)}/studio`;
  return {
    view: (id) => get(base(id), asView),
    draftVision: (id, paragraph) => post(`${base(id)}/vision/draft`, { paragraph }, asView),
    saveVision: (id, req) => call("PUT", `${base(id)}/vision/draft`, req, asView),
    discardVision: (id) => call("DELETE", `${base(id)}/vision/draft`, undefined, asView),
    editVision: (id) => post(`${base(id)}/vision/edit`, {}, asView),
    approveVision: (id) => post(`${base(id)}/vision/approve`, {}, asView),
    addSource: (id, req) => post(`${base(id)}/sources`, req, asView),
    removeSource: (id, s) => call("DELETE", `${base(id)}/sources/${enc(s)}`, undefined, asView),
    runScan: (id, focus) => post(`${base(id)}/scans`, { focus }, asView),
    updateStory: (id, s, req) => call("PUT", `${base(id)}/stories/${enc(s)}`, req, asView),
    decideStories: (id, req) => post(`${base(id)}/stories/decide`, req, asView),
    handStories: (id, storyIds) =>
      post(`${base(id)}/stories/hand`, { storyIds }, (v) => HandStudioStoriesResponse.parse(v)),
  };
}
