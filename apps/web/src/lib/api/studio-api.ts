import { type SaveStudioVisionRequest, StudioView } from "@codefactory/contracts";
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
  };
}
