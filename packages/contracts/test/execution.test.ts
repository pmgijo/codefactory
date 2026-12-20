import { describe, expect, it } from "vitest";
import {
  BackendStatus,
  DEFAULT_SANDBOX_ALLOW_HOSTS,
  describeUnpushedWork,
  ExecutionBackendsResponse,
  GatewayConfig,
  hasUnpushedWork,
  Project,
  ProjectExecutionBackend,
  ProviderCapabilities,
  RunnerCommand,
  RunnerCommandResults,
  SandboxAgentsStatus,
  SandboxHostPattern,
  SandboxRef,
  SandboxSpec,
  SandboxSummary,
  SandboxTrust,
  SandboxTrustCapture,
  SandboxTrustRequest,
  SandboxTrustResponse,
  Settings,
  sandboxAllowList,
  sandboxEgressName,
  sandboxHostAllowed,
  sandboxNetworkName,
  sandboxRefFor,
  UnpushedWork,
  UpdateProjectRequest,
  WorktreeCleanupOutcome,
} from "../src";
import { sampleProject } from "./fixtures";

function roundTrip<T>(schema: { parse: (v: unknown) => T }, value: unknown): T {
  const first = schema.parse(value);
  const second = schema.parse(JSON.parse(JSON.stringify(first)));
  expect(second).toEqual(first);
  return second;
}

// Remote runners phase 4a (#309): a project's agent sessions can run in Docker containers.
describe("execution backends", () => {
  it("defaults a project to local, so projects from before the setting still parse", () => {
    const { execution: _e, ...rest } = sampleProject;
    expect(Project.parse(rest).execution).toEqual({ backend: "local" });
    expect(Project.parse({ ...rest, execution: {} }).execution).toEqual({ backend: "local" });
    // A docker project from before the network setting keeps the open network it had.
    expect(
      Project.parse({ ...rest, execution: { backend: "docker" } }).execution.network,
    ).toBeUndefined();
  });

  it("round-trips a docker project and refuses unknown backends", () => {
    const project = roundTrip(Project, { ...sampleProject, execution: { backend: "docker" } });
    expect(project.execution.backend).toBe("docker");
    expect(Project.safeParse({ ...sampleProject, execution: { backend: "vm" } }).success).toBe(
      false,
    );
    expect(ProjectExecutionBackend.options).toEqual(["local", "docker"]);
  });

  it("is changed through the project update request", () => {
    const patch = { execution: { backend: "docker" } };
    expect(roundTrip(UpdateProjectRequest, patch)).toEqual(patch);
    expect(UpdateProjectRequest.safeParse({ execution: { backend: "upstash" } }).success).toBe(
      false,
    );
  });

  it("round-trips backend statuses and the API response", () => {
    const docker: BackendStatus = {
      backend: "docker",
      available: false,
      code: "daemon_down",
      version: null,
      reason: "Docker is installed but its daemon isn't running",
      fix: "Start Docker Desktop (or the docker service), then check again",
    };
    roundTrip(BackendStatus, docker);
    const local = { ...docker, backend: "local", available: true, code: "ok", reason: null };
    roundTrip(ExecutionBackendsResponse, { backends: [local, docker] });
    expect(BackendStatus.safeParse({ ...docker, code: "broken" }).success).toBe(false);
  });

  it("round-trips sandbox specs, references and summaries", () => {
    const spec = roundTrip(SandboxSpec, {
      recordId: "3f2a1b4c-9d8e7f",
      sessionId: "s1",
      projectId: "p1",
      image: "codefactory-runner:0.7.2",
      cpus: 2,
      memoryMb: 4096,
    });
    expect(spec.fake).toBe(false);
    expect(SandboxSpec.safeParse({ ...spec, memoryMb: 0 }).success).toBe(false);
    const ref = roundTrip(SandboxRef, sandboxRefFor("codefactory-3f2a1b4c-9d8e7f"));
    expect(ref).toEqual({
      backend: "docker",
      container: "codefactory-3f2a1b4c-9d8e7f",
      volume: "codefactory-3f2a1b4c-9d8e7f-data",
    });
    roundTrip(SandboxSummary, {
      container: ref.container,
      volume: ref.volume,
      sessionId: "s1",
      projectId: "p1",
      recordId: "3f2a1b4c-9d8e7f",
      version: "0.7.2",
      state: "exited",
    });
  });

  // #337: a container's clone is the only copy of what it hasn't pushed.
  it("round-trips what exists only in a clone, its runner command and the archive outcome", () => {
    expect(RunnerCommand.parse({ name: "git.unpushed", cwd: "/data/ws/s1" })).toEqual({
      name: "git.unpushed",
      cwd: "/data/ws/s1",
    });
    const work = roundTrip(RunnerCommandResults["git.unpushed"], {
      current: "codefactory/fix",
      uncommitted: 3,
      branches: [{ name: "codefactory/fix", commits: 2 }],
      stashes: 1,
    });
    expect(UnpushedWork.safeParse({ ...work, branches: [{ name: "x", commits: 0 }] }).success).toBe(
      false,
    );
    const kept = roundTrip(WorktreeCleanupOutcome, {
      status: "kept_changes",
      message: "kept",
      unpushed: work,
    });
    expect(kept.unpushed).toEqual(work);
    // Outcomes from before it existed still parse.
    expect(WorktreeCleanupOutcome.parse({ status: "removed", message: null }).unpushed).toBe(
      undefined,
    );
  });

  it("describes unpushed work in a few words", () => {
    const none = { current: "main", uncommitted: 0, branches: [], stashes: 0 };
    expect(hasUnpushedWork(none)).toBe(false);
    expect(describeUnpushedWork(none)).toBe("");
    const one = { ...none, branches: [{ name: "codefactory/fix", commits: 1 }] };
    expect(hasUnpushedWork(one)).toBe(true);
    expect(describeUnpushedWork(one)).toBe("1 unpushed commit on codefactory/fix");
    expect(
      describeUnpushedWork({
        current: null,
        uncommitted: 3,
        branches: [
          { name: "codefactory/fix", commits: 2 },
          { name: "HEAD", commits: 1 },
        ],
        stashes: 2,
      }),
    ).toBe(
      "2 unpushed commits on codefactory/fix, 1 unpushed commit on a detached HEAD, uncommitted changes in 3 files and 2 stashes",
    );
    expect(describeUnpushedWork({ ...none, stashes: 1 })).toBe("1 stash");
  });

  it("marks providers that need no credentials (absent: they need some)", () => {
    const base = {
      resume: true,
      steer: true,
      interrupt: true,
      approvals: true,
      userQuestions: false,
      subagents: false,
      rollback: false,
      fork: false,
      images: false,
      planMode: false,
      reasoningEffort: false,
      mcp: true,
      skills: false,
    };
    expect(ProviderCapabilities.parse(base).credentialFree).toBeUndefined();
    expect(roundTrip(ProviderCapabilities, { ...base, credentialFree: true }).credentialFree).toBe(
      true,
    );
  });
});

// Restricted network for Docker sandboxes: an allow-list behind an egress proxy, off by default.
describe("sandbox network", () => {
  it("round-trips a restricted project with its own hosts, normalised", () => {
    const project = roundTrip(Project, {
      ...sampleProject,
      execution: {
        backend: "docker",
        network: "restricted",
        allowHosts: [" Npm.Corp.Example ", "*.mirror.example.com"],
      },
    });
    expect(project.execution).toEqual({
      backend: "docker",
      network: "restricted",
      allowHosts: ["npm.corp.example", "*.mirror.example.com"],
    });
  });

  it("refuses hosts that aren't plain host names", () => {
    for (const bad of [
      "https://example.com",
      "example.com:443",
      "example.com/path",
      "10.0.0.1",
      "localhost",
      "*",
      "*.com.",
      "exa mple.com",
      "user@example.com",
    ]) {
      expect(SandboxHostPattern.safeParse(bad).success, bad).toBe(false);
    }
    expect(SandboxHostPattern.parse("*.example.com")).toBe("*.example.com");
  });

  it("matches hosts against the allow-list", () => {
    const allow = ["registry.npmjs.org", "*.example.com"];
    expect(sandboxHostAllowed("registry.npmjs.org", allow)).toBe(true);
    expect(sandboxHostAllowed("REGISTRY.npmjs.org.", allow)).toBe(true);
    expect(sandboxHostAllowed("a.b.example.com", allow)).toBe(true);
    expect(sandboxHostAllowed("example.com", allow)).toBe(false);
    expect(sandboxHostAllowed("evilexample.com", allow)).toBe(false);
    expect(sandboxHostAllowed("registry.npmjs.org.evil.com", allow)).toBe(false);
    expect(sandboxHostAllowed("140.82.112.3", ["140.82.112.3"])).toBe(false);
    expect(sandboxHostAllowed("[::1]", allow)).toBe(false);
    expect(sandboxHostAllowed("", allow)).toBe(false);
  });

  it("allows GitHub and the npm registry by default, and parses every default", () => {
    expect(sandboxHostAllowed("github.com", DEFAULT_SANDBOX_ALLOW_HOSTS)).toBe(true);
    expect(sandboxHostAllowed("registry.npmjs.org", DEFAULT_SANDBOX_ALLOW_HOSTS)).toBe(true);
    expect(sandboxHostAllowed("example.com", DEFAULT_SANDBOX_ALLOW_HOSTS)).toBe(false);
    for (const host of DEFAULT_SANDBOX_ALLOW_HOSTS)
      expect(SandboxHostPattern.parse(host)).toBe(host);
  });

  it("puts the defaults first in a project's allow-list, without repeats", () => {
    const list = sandboxAllowList({ allowHosts: ["npm.corp.example", "github.com"] });
    expect(list.slice(0, DEFAULT_SANDBOX_ALLOW_HOSTS.length)).toEqual([
      ...DEFAULT_SANDBOX_ALLOW_HOSTS,
    ]);
    expect(list.at(-1)).toBe("npm.corp.example");
    expect(list.filter((h) => h === "github.com")).toHaveLength(1);
    expect(sandboxAllowList({})).toEqual([...DEFAULT_SANDBOX_ALLOW_HOSTS]);
  });

  it("names a sandbox's egress proxy and network after its container", () => {
    expect(sandboxEgressName("codefactory-abc")).toBe("codefactory-abc-egress");
    expect(sandboxNetworkName("codefactory-abc")).toBe("codefactory-abc-net");
  });

  it("takes a partial execution patch", () => {
    expect(UpdateProjectRequest.parse({ execution: { network: "restricted" } }).execution).toEqual({
      network: "restricted",
    });
    expect(
      UpdateProjectRequest.safeParse({ execution: { allowHosts: ["http://x.example"] } }).success,
    ).toBe(false);
  });

  it("keeps a restricted spec's network fields and leaves old specs open", () => {
    const base = {
      recordId: "r1",
      sessionId: "00000000-0000-4000-8000-000000000001",
      projectId: "p-1",
      image: "codefactory-runner:1.0.0",
      cpus: 2,
      memoryMb: 4096,
    };
    expect(SandboxSpec.parse(base).network).toBeUndefined();
    const spec = roundTrip(SandboxSpec, {
      ...base,
      network: "restricted",
      allowHosts: ["github.com"],
      upstreamProxy: "http://proxy.corp.example:8080",
    });
    expect(spec.network).toBe("restricted");
  });

  it("has the sandbox kill switch on by default", () => {
    expect(Settings.parse({}).sandboxes).toEqual({
      enabled: true,
      proxy: null,
      agents: false,
      warmPool: false,
      warmPoolSize: 2,
    });
    expect(Settings.parse({ sandboxes: { enabled: false } }).sandboxes.enabled).toBe(false);
  });
});

describe("sandbox trust", () => {
  it("round-trips a capture and the trust in force", () => {
    const cert = {
      subject: "CN=Example Root CA, O=Example",
      issuer: "CN=Example Root CA, O=Example",
      fingerprint256: "AA:BB",
      validTo: "Jan  1 00:00:00 2040 GMT",
      selfSigned: true,
    };
    const capture = {
      host: "github.com",
      proxy: null,
      inspected: true,
      certificates: [cert],
      complete: true,
    };
    expect(SandboxTrustCapture.parse(JSON.parse(JSON.stringify(capture)))).toEqual(capture);
    const trust = {
      host: "github.com",
      certificates: [cert],
      trustedAt: "2026-12-19T00:00:00.000Z",
    };
    expect(SandboxTrustResponse.parse({ trust })).toEqual({ trust });
    expect(() => SandboxTrust.parse({ ...trust, certificates: [] })).toThrow();
    expect(() => SandboxTrustRequest.parse({ fingerprints: [] })).toThrow();
    expect(
      Settings.parse({ sandboxes: { proxy: " http://127.0.0.1:3128 " } }).sandboxes.proxy,
    ).toBe("http://127.0.0.1:3128");
  });
});

describe("sandbox agents", () => {
  it("round-trips the status and a gateway carrying Claude Code's own variables", () => {
    const status = {
      enabled: true,
      source: "claude-settings",
      endpoint: "https://gateway.example.com",
      providerSlug: null,
      model: null,
      hosts: ["gateway.example.com"],
      installed: false,
      problem: "Run Set up once",
    };
    expect(SandboxAgentsStatus.parse(JSON.parse(JSON.stringify(status)))).toEqual(status);
    const gateway = {
      kind: "portkey",
      url: "https://gateway.example.com",
      apiKey: "k",
      claudeEnv: { ANTHROPIC_BASE_URL: "https://gateway.example.com" },
    };
    expect(GatewayConfig.parse(gateway)).toEqual(gateway);
    expect(Settings.parse({}).sandboxes.agents).toBe(false);
  });
});
