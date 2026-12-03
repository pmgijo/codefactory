import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { badRequest } from "../services/errors";

/** `/api/sonar`: whether CodeFactory can reach the Sonar server with its token (`docs/sonar.md`). */
export function sonarRoutes(s: AppServices) {
  return new Hono().get("/", async (c) => c.json(await s.sonar.status()));
}

/** `/api/projects/:id/sonar/*`: a pull request's Sonar details, and finding the project's keys. */
export function projectSonarRoutes(s: AppServices) {
  return new Hono()
    .get("/:id/sonar/pr/:number", async (c) => {
      const number = Number(c.req.param("number"));
      if (!Number.isInteger(number) || number <= 0) throw badRequest("Expected a PR number");
      const fresh = c.req.query("fresh") === "1";
      return c.json(await s.sonar.report(c.req.param("id"), number, { fresh }));
    })
    .post("/:id/sonar/detect", async (c) => c.json(await s.sonar.detect(c.req.param("id"))));
}
