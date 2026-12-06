import { StorageCleanupOptions } from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/**
 * `/api/storage` (`docs/storage.md`): the database's size by part, what a cleanup would remove,
 * and the cleanup itself.
 */
export function storageRoutes(s: AppServices) {
  return new Hono()
    .get("/", (c) => c.json(s.storage.status()))
    .post("/preview", jsonBody(StorageCleanupOptions), (c) =>
      c.json(s.storage.preview(c.req.valid("json"))),
    )
    .post("/cleanup", jsonBody(StorageCleanupOptions), (c) =>
      c.json(s.storage.cleanup(c.req.valid("json"))),
    );
}
