import type { StudioView } from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";

/**
 * `/api/projects/:id/studio/...`: a project's Product Studio. Mounted under `/projects`. Every
 * route answers 404 `studio_off` while Product Studio is switched off, and every change answers
 * the whole `StudioView`.
 */
export function projectStudioRoutes(s: AppServices) {
  return new Hono().get("/:id/studio", (c) => c.json<StudioView>(s.studio.view(c.req.param("id"))));
}
