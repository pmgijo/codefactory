import { SecurityFixRequest, type SecurityReportView } from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { fixesSince, securityWork } from "../services/security/work";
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
      const now = new Date();
      const work = securityWork(
        projectId,
        report,
        {
          items: s.factory.data.items(projectId),
          runs: s.automations.runs.activeWithSession(),
          fixes: s.security.fixes(projectId, fixesSince(now)),
          session: (id) => s.sessionRepo.find(id)?.session,
        },
        now,
      );
      const view: SecurityReportView = { ...report, work };
      return c.json(view);
    })
    .get("/:id/security/snyk-targets", async (c) =>
      c.json(await s.security.snykTargets(c.req.param("id"))),
    )
    .post("/:id/security/fix", jsonBody(SecurityFixRequest), async (c) =>
      c.json(await s.security.fix(c.req.param("id"), c.req.valid("json"))),
    );
}
