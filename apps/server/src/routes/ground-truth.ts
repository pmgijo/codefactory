import {
  ApplyGatesRequest,
  type ApplyGatesResponse,
  ApplyProtectedPathsRequest,
  type GroundTruthResponse,
  StartSurveyRequest,
} from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/**
 * A project's ground truth (§12.8). `GET` answers with the last scan (scanning a project never
 * scanned), its proposed gates, the survey and its drafts still waiting. `scan` scans again now.
 * `apply` writes chosen proposed gates into `.codefactory/project.json` (400 `gate_not_proposed`
 * for an id the proposal doesn't have, `project_config_invalid` for a file that isn't valid
 * JSON); `protected-paths` adds globs to the project's protected paths. `survey` scans again and
 * starts the Read-only survey (409 `survey_running`, `survey_no_provider`); `survey/stop` stops
 * it, keeping its drafts. Nothing here installs, runs or commits anything.
 */
export function projectGroundTruthRoutes(s: AppServices) {
  const gt = s.groundTruth;
  const view = (id: string) => gt.view(id);
  return new Hono()
    .get("/:id/ground-truth", async (c) =>
      c.json<GroundTruthResponse>(await view(c.req.param("id"))),
    )
    .post("/:id/ground-truth/scan", async (c) => {
      const id = c.req.param("id");
      await gt.scan(id);
      return c.json<GroundTruthResponse>(await view(id));
    })
    .post("/:id/ground-truth/apply", jsonBody(ApplyGatesRequest), (c) =>
      c.json<ApplyGatesResponse>(gt.applyGates(c.req.param("id"), c.req.valid("json").gateIds)),
    )
    .post("/:id/ground-truth/survey", jsonBody(StartSurveyRequest), async (c) => {
      const id = c.req.param("id");
      await s.groundTruthSurveys.begin(id, "button", c.req.valid("json").provider);
      return c.json<GroundTruthResponse>(await view(id), 201);
    })
    .post("/:id/ground-truth/survey/stop", async (c) => {
      const id = c.req.param("id");
      await s.groundTruthSurveys.stopSurvey(id);
      return c.json<GroundTruthResponse>(await view(id));
    })
    .post("/:id/ground-truth/protected-paths", jsonBody(ApplyProtectedPathsRequest), async (c) => {
      const id = c.req.param("id");
      gt.applyProtectedPaths(id, c.req.valid("json").globs);
      return c.json<GroundTruthResponse>(await view(id));
    });
}
