import { SecurityFixRequest, type SecurityReportView } from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/** `/api/security`: whether CodeFactory can read Snyk and Wiz (`docs/security-issues.md`). */
export function securityRoutes(s: AppServices) {
  return new Hono().get("/", async (c) => c.json({ connections: await s.security.status() }));
}

/** `/api/projects/:id/security*`: a project's open issues, linking it, and fixing issues. */
export function projectSecurityRoutes(s: AppServices) {
  return new Hono()
    .get("/:id/security", async (c) => {
      const projectId = c.req.param("id");
      const fresh = c.req.query("fresh") === "1";
      const report = await s.security.report(projectId, { fresh });
      const view: SecurityReportView = { ...report, work: s.security.work(projectId, report) };
      return c.json(view);
    })
    .get("/:id/security/snyk-targets", async (c) =>
      c.json(await s.security.snykTargets(c.req.param("id"))),
    )
    .post("/:id/security/fix", jsonBody(SecurityFixRequest), async (c) =>
      c.json(await s.security.fix(c.req.param("id"), c.req.valid("json"))),
    );
}
