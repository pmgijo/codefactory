import {
  type ExecutionBackendsResponse,
  type SandboxAgentsSetupResponse,
  type SandboxAgentsStatus,
  type SandboxCheckResponse,
  type SandboxPoolStatus,
  type SandboxTrustCapture,
  SandboxTrustRequest,
  type SandboxTrustResponse,
} from "@codefactory/contracts";
import { Hono } from "hono";
import { z } from "zod";
import type { SandboxTrustService } from "../execution/trust/service";
import type { AppServices } from "../services/container";
import { ServiceError } from "../services/errors";
import { jsonBody, queryOf } from "./validate";

/**
 * `/api/execution`: where agent sessions can run (`docs/remote-runners.md` §5). `backends` says
 * whether each backend can be used now, with the reason and the fix when it can't; given a
 * project, also whether that project may use it. `refresh=true` checks again instead of using
 * the last result (kept 30 s).
 *
 * `sandbox-trust` is the corporate proxy's certificates (§5.2 "Corporate proxy"): `capture` reads
 * the chain and shows who issued it; `PUT` trusts exactly that capture (its fingerprints, 409
 * `sandbox_trust_mismatch` otherwise); `DELETE` stops trusting it. `sandbox-check` tests HTTPS
 * from this machine and from a container. All but `GET` answer 409 `sandboxes_disabled` while the
 * sandbox kill switch is off.
 *
 * `sandbox-agents` is agents through the model gateway (§14): what was found on this machine (no
 * secret), and `setup`, the one step that installs Claude Code for sandboxes and checks the gateway
 * from a container (409 `sandbox_agents_disabled` while "Agents in sandboxes" is off).
 *
 * `sandbox-pool` is "Keep sandboxes ready": how many idle sandboxes are ready and starting.
 */
export function executionRoutes(s: AppServices) {
  const trust = (): SandboxTrustService => {
    const service = s.sandboxes.trust;
    if (!service)
      throw new ServiceError(503, "backend_unavailable", "Docker sandboxes aren't offered here");
    return service;
  };
  const agents = () => {
    const service = s.sandboxes.agents;
    if (!service)
      throw new ServiceError(503, "backend_unavailable", "Docker sandboxes aren't offered here");
    return service;
  };
  return new Hono()
    .get(
      "/backends",
      queryOf(
        z.object({ projectId: z.string().min(1).optional(), refresh: z.enum(["true"]).optional() }),
      ),
      async (c) => {
        const { projectId, refresh } = c.req.valid("query");
        const project = projectId ? s.projects.get(projectId) : undefined;
        const backends = await s.sandboxes.statuses(project, { refresh: refresh === "true" });
        return c.json<ExecutionBackendsResponse>({ backends });
      },
    )
    .get("/sandbox-trust", (c) =>
      c.json<SandboxTrustResponse>({ trust: s.sandboxes.trust?.current() ?? null }),
    )
    .post("/sandbox-trust/capture", async (c) =>
      c.json<SandboxTrustCapture>(await trust().capture()),
    )
    .put("/sandbox-trust", jsonBody(SandboxTrustRequest), (c) =>
      c.json<SandboxTrustResponse>({ trust: trust().trust(c.req.valid("json").fingerprints) }),
    )
    .delete("/sandbox-trust", (c) => {
      trust().untrust();
      return c.json<SandboxTrustResponse>({ trust: null });
    })
    .post("/sandbox-check", async (c) => c.json<SandboxCheckResponse>(await trust().check()))
    .get("/sandbox-agents", async (c) => c.json<SandboxAgentsStatus>(await agents().status()))
    .post("/sandbox-agents/setup", async (c) =>
      c.json<SandboxAgentsSetupResponse>(await agents().setup()),
    )
    .get("/sandbox-pool", (c) => {
      const pool = s.sandboxes.pool;
      if (!pool)
        throw new ServiceError(503, "backend_unavailable", "Docker sandboxes aren't offered here");
      return c.json<SandboxPoolStatus>(pool.status());
    });
}
