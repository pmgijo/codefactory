import { DiskCleanupRequest } from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/** `/api/disk` (§9): free space where the worktrees live, and cleaning up finished ones. */
export function diskRoutes(s: AppServices) {
  return new Hono()
    .get("/", (c) => c.json(s.disk.status()))
    .post("/cleanup", jsonBody(DiskCleanupRequest), async (c) =>
      c.json(await s.disk.cleanup(c.req.valid("json").sessionIds)),
    );
}
