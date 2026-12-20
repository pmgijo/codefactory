import {
  applyProjectTiersPatch,
  type BackendStatus,
  isActiveSession,
  type Project,
  type SandboxAgentsStatus,
  type SandboxTrust,
  type SandboxTrustCapture,
} from "@codefactory/contracts";
import type { CodeFactoryClient } from "../client";
import { ApiRequestError } from "../http";
import { defaultFactoryLimits } from "./fixtures/ops";
import { uid } from "./live";
import type { MockWorld } from "./world";

type MockProjectApi = Pick<
  CodeFactoryClient,
  | "createProject"
  | "updateProject"
  | "executionBackends"
  | "sandboxTrust"
  | "captureSandboxTrust"
  | "trustSandboxCertificates"
  | "untrustSandboxCertificates"
  | "checkSandboxNetwork"
  | "sandboxAgents"
  | "setupSandboxAgents"
  | "sandboxPool"
  | "providerFailover"
  | "reorderProjects"
  | "refreshProject"
  | "disconnectGithub"
  | "archiveProject"
>;

const MOCK_CAPTURE: SandboxTrustCapture = {
  host: "github.com",
  proxy: "http://127.0.0.1:3128",
  inspected: true,
  complete: true,
  certificates: [
    {
      subject: "CN=Example Issuing CA, O=Example",
      issuer: "CN=Example Root CA, O=Example",
      fingerprint256: "AA:11:22:33",
      validTo: "Jan  1 00:00:00 2030 GMT",
      selfSigned: false,
    },
    {
      subject: "CN=Example Root CA, O=Example",
      issuer: "CN=Example Root CA, O=Example",
      fingerprint256: "BB:44:55:66",
      validTo: "Jan  1 00:00:00 2040 GMT",
      selfSigned: true,
    },
  ],
};
let mockTrust: SandboxTrust | null = null;
let mockAgentsInstalled = false;

/** The mock machine's Claude Code settings point at a made-up gateway. */
function mockAgents(): SandboxAgentsStatus {
  return {
    enabled: true,
    source: "claude-settings",
    endpoint: "https://gateway.example.com/v1",
    providerSlug: null,
    model: "example-sonnet",
    hosts: ["gateway.example.com"],
    installed: mockAgentsInstalled,
    problem: mockAgentsInstalled ? null : "Run Set up once to install Claude Code for sandboxes",
  };
}

const NOT_GITHUB =
  "Docker sandboxes need a GitHub project: each container clones the repository from GitHub";

/** The mock machine has Docker; a local project still can't use it. */
function mockBackends(project?: Project): BackendStatus[] {
  const docker: BackendStatus = {
    backend: "docker",
    available: true,
    code: "ok",
    version: "29.6.1",
    reason: null,
    fix: null,
  };
  return [
    { backend: "local", available: true, code: "ok", version: null, reason: null, fix: null },
    project && project.kind !== "github"
      ? { ...docker, available: false, code: "unsupported_project", reason: NOT_GITHUB }
      : docker,
  ];
}

const later = <T>(value: T, ms: number): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

/** Projects in the mock: add, update (and pin), reorder. Mirrors the server's validation. */
export function mockProjectApi(world: MockWorld): MockProjectApi {
  const find = (id: string) => {
    const project = world.snapshot.projects.find((p) => p.id === id);
    if (!project) throw new ApiRequestError(404, "project_not_found", `No project ${id}`);
    return project;
  };

  return {
    async createProject(input) {
      const { source } = input;
      const path =
        source.type === "local"
          ? source.path
          : `C:\\Users\\leon\\Code\\${source.url
              .split("/")
              .at(-1)
              ?.replace(/\.git$/, "")}`;
      const name = input.name ?? path.split("\\").at(-1) ?? "project";
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .slice(0, 40) || "project";
      const now = new Date().toISOString();
      const last = Math.max(-1, ...world.snapshot.projects.map((p) => p.sortOrder));
      const project: Project = {
        id: uid("p"),
        kind: "local",
        name,
        slug,
        path,
        isGitRepo: true,
        defaultBranch: "main",
        defaultProvider: null,
        defaultModel: null,
        defaultEffort: null,
        autonomy: null,
        autonomyMode: "assisted",
        visionPath: ".codefactory/VISION.md",
        factoryLimits: defaultFactoryLimits,
        killSwitch: false,
        timezone: null,
        agentCiEnv: true,
        execution: { backend: "local" },
        pinned: false,
        sortOrder: last + 1,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      world.emitDomain({ type: "project.created", sessionId: null, payload: { project } });
      return later(
        {
          project,
          detected: {
            isGitRepo: true,
            gitRoot: path,
            remoteUrl: null,
            github: null,
            defaultBranch: "main",
            currentBranch: "main",
            packageManager: "pnpm" as const,
            suggestedSetupCommands: ["pnpm install"],
          },
        },
        400,
      );
    },

    async executionBackends({ projectId } = {}) {
      return later({ backends: mockBackends(projectId ? find(projectId) : undefined) }, 120);
    },

    // Corporate certificates: a mock proxy that inspects HTTPS with a made-up authority.
    async sandboxTrust() {
      return later({ trust: mockTrust }, 80);
    },
    async captureSandboxTrust() {
      return later(MOCK_CAPTURE, 400);
    },
    async trustSandboxCertificates(fingerprints) {
      const shown = MOCK_CAPTURE.certificates.map((c) => c.fingerprint256);
      if (fingerprints.length !== shown.length || shown.some((f) => !fingerprints.includes(f))) {
        throw new ApiRequestError(409, "sandbox_trust_mismatch", "Capture again");
      }
      mockTrust = {
        host: MOCK_CAPTURE.host,
        certificates: MOCK_CAPTURE.certificates,
        trustedAt: new Date().toISOString(),
      };
      return later({ trust: mockTrust }, 120);
    },
    async untrustSandboxCertificates() {
      mockTrust = null;
      return later({ trust: null }, 80);
    },
    async checkSandboxNetwork() {
      const trusted = mockTrust !== null;
      return later(
        {
          proxy: MOCK_CAPTURE.proxy,
          ok: trusted,
          steps: [
            {
              name: "Proxy",
              ok: true,
              detail: `${MOCK_CAPTURE.proxy} (found on this machine) accepts connections.`,
            },
            trusted
              ? {
                  name: "Certificates",
                  ok: true,
                  detail: "HTTPS is inspected by Example Root CA, which sandboxes trust.",
                }
              : {
                  name: "Certificates",
                  ok: false,
                  detail: "HTTPS is inspected by Example Root CA, which sandboxes don't trust yet.",
                  fix: "Capture the certificates, check who issued them, and trust them.",
                },
            trusted
              ? {
                  name: "From a container",
                  ok: true,
                  detail: "A container reached https://github.com (HTTP 200).",
                }
              : {
                  name: "From a container",
                  ok: false,
                  detail:
                    "A container couldn't reach https://github.com: SELF_SIGNED_CERT_IN_CHAIN self-signed certificate in certificate chain",
                  fix: "Capture the certificates, check who issued them, and trust them.",
                },
          ],
        },
        600,
      );
    },

    async sandboxAgents() {
      return later(mockAgents(), 80);
    },
    async providerFailover() {
      return later({ enabled: true, down: [] }, 80);
    },
    async sandboxPool() {
      return later(
        { enabled: true, size: 2, ready: 2, starting: 0, shaped: true, lastError: null },
        80,
      );
    },
    async setupSandboxAgents() {
      mockAgentsInstalled = true;
      return later(
        {
          status: mockAgents(),
          ok: true,
          steps: [
            {
              name: "Gateway",
              ok: true,
              detail:
                "https://gateway.example.com/v1, from Claude Code's settings on this machine.",
            },
            { name: "Install", ok: true, detail: "Claude Code 2.1.0 is ready for sandboxes." },
            {
              name: "Reach the gateway",
              ok: true,
              detail: "A container reached https://gateway.example.com/v1 (HTTP 404).",
            },
          ],
        },
        900,
      );
    },

    async updateProject(id, patch) {
      if (patch.execution?.backend === "docker" && find(id).kind !== "github") {
        throw new ApiRequestError(400, "backend_unavailable", NOT_GITHUB);
      }
      const current = find(id);
      const { tiers, execution, ...rest } = patch;
      const project = {
        ...current,
        ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
        updatedAt: new Date().toISOString(),
      } as Project;
      // Execution merges as the server does: only the fields the patch names change.
      if (execution) {
        project.execution = {
          ...current.execution,
          ...Object.fromEntries(Object.entries(execution).filter(([, v]) => v !== undefined)),
        };
      }
      if (patch.jira === null) delete project.jira;
      if (patch.sonar === null) delete project.sonar;
      if (patch.security === null) delete project.security;
      if (patch.worktreeFiles === null) delete project.worktreeFiles;
      if (patch.writableFolders?.length === 0) delete project.writableFolders;
      // Tiers merge as the server does: a patch changes the tiers it names, null clears them all.
      if (tiers === null) delete project.tiers;
      else if (tiers) project.tiers = applyProjectTiersPatch(current.tiers, tiers);
      world.emitDomain({ type: "project.updated", sessionId: null, payload: { project } });
      return later(project, 80);
    },

    async reorderProjects(projectIds) {
      const active = world.snapshot.projects.map((p) => p.id);
      const unique = new Set(projectIds);
      if (
        unique.size !== projectIds.length ||
        unique.size !== active.length ||
        active.some((id) => !unique.has(id))
      ) {
        throw new ApiRequestError(
          400,
          "invalid_order",
          "The order must list every active project exactly once",
        );
      }
      world.emitDomain({ type: "projects.reordered", sessionId: null, payload: { projectIds } });
      return later(world.snapshot.projects, 80);
    },

    // The mock has no folders to look at: every check finds the project as it is.
    async refreshProject(id) {
      const project = find(id);
      const message =
        project.kind === "github"
          ? project.remoteWarning
            ? `This folder has no GitHub remote on origin any more; GitHub features still use ${project.github.owner}/${project.github.repo}`
            : `Connected to ${project.github.owner}/${project.github.repo}`
          : "Still no GitHub remote on origin";
      const outcome = project.remoteWarning ? "github_remote_missing" : "unchanged";
      return later({ project, outcome, changed: false, message, detected: null }, 300);
    },

    async disconnectGithub(id) {
      const current = find(id);
      if (current.kind !== "github") {
        throw new ApiRequestError(409, "not_a_github_project", `${current.name} is not on GitHub`);
      }
      const { github: _github, remoteWarning: _warning, ...rest } = current;
      const project: Project = { ...rest, kind: "local", updatedAt: new Date().toISOString() };
      world.emitDomain({ type: "project.updated", sessionId: null, payload: { project } });
      return later({ project }, 80);
    },

    async archiveProject(id) {
      const { id: projectId } = find(id);
      // As the server does: refused while a session of the project is working or about to.
      if (world.snapshot.sessions.some((s) => s.projectId === projectId && isActiveSession(s))) {
        throw new ApiRequestError(
          409,
          "project_has_active_sessions",
          "Sessions of this project are still working or waiting to start. Stop them first.",
        );
      }
      world.emitDomain({ type: "project.archived", sessionId: null, payload: { projectId } });
      return later(undefined, 80);
    },
  };
}
