import { StudioView } from "@codefactory/contracts";
import type { Fetcher } from "./http";

/**
 * `/api/projects/:id/studio`: a project's Product Studio. Every change answers with the whole
 * view. 404 `studio_off` while the server runs without `CODEFACTORY_PRODUCT_STUDIO=1`.
 */
export interface StudioApi {
  view(projectId: string): Promise<StudioView>;
}

const enc = encodeURIComponent;
const asView = (v: unknown) => StudioView.parse(v);

export function httpStudioApi(http: Fetcher): StudioApi {
  const { get } = http;
  const base = (id: string) => `/projects/${enc(id)}/studio`;
  return {
    view: (id) => get(base(id), asView),
  };
}
