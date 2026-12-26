import {
  type SecurityClaimsResponse,
  SecurityFixRequest,
  type SecurityResetResponse,
} from "@codefactory/contracts";
import { Hono } from "hono";
import type { AppServices } from "../services/container";
import { jsonBody } from "./validate";

/** `/api/security`: whether CodeFactory can read Snyk and Wiz (`docs/security-issues.md`). */
export function securityRoutes(s: AppServices) {
  return new Hono().get("/", async (c) => c.json({ connections: await s.security.status() }));
}

/**
 * `/api/projects/:id/security*`: a project's open issues, linking it, and fixing issues.
 * `POST security/reset` is the Security tab's **Reset**: every factory batch, automation run and
 * fix session with no open pull request and no session at work lets go of its findings.
 */
export function projectSecurityRoutes(s: AppServices) {
  return (
    new Hono()
      .get("/:id/security", async (c) => {
        const fresh = c.req.query("fresh") === "1";
        return c.json(await s.security.report(c.req.param("id"), { fresh }));
      })
      // Every finding a fix holds (`FindingClaims`): the Security tab's "Being fixed" tags.
      .get("/:id/security/claims", (c) =>
        c.json({ claims: s.security.claims(c.req.param("id")) } satisfies SecurityClaimsResponse),
      )
      .get("/:id/security/snyk-targets", async (c) =>
        c.json(await s.security.snykTargets(c.req.param("id"))),
      )
      .post("/:id/security/fix", jsonBody(SecurityFixRequest), async (c) =>
        c.json(await s.security.fix(c.req.param("id"), c.req.valid("json"))),
      )
      .post("/:id/security/reset", async (c) =>
        c.json((await s.security.reset(c.req.param("id"))) satisfies SecurityResetResponse),
      )
  );
}
