import { describe, expect, it } from "vitest";
import {
  AutonomyLevel,
  CODEFACTORY_CREDENTIAL_FILES,
  CODEFACTORY_MCP_CONFIG_DIR,
  INVALID_COPY_SUFFIX,
  ProviderCapabilities,
  SessionOptions,
} from "../src";

describe("permission levels (§11.2)", () => {
  it("keeps the permission levels in order and round-trips each one", () => {
    expect(AutonomyLevel.options).toEqual([
      "read_only",
      "supervised",
      "auto",
      "full",
      "unattended",
    ]);
    for (const level of AutonomyLevel.options) {
      expect(AutonomyLevel.parse(JSON.parse(JSON.stringify(level)))).toBe(level);
    }
    expect(AutonomyLevel.safeParse("readonly").success).toBe(false);
  });

  it("round-trips session options at read_only", () => {
    const opts = SessionOptions.parse({
      sessionId: "s1",
      role: "agent",
      cwd: "/repo",
      autonomy: "read_only",
    });
    expect(SessionOptions.parse(JSON.parse(JSON.stringify(opts)))).toEqual(opts);
  });

  it("round-trips the session's own branch, and leaves it out by default", () => {
    const base = { sessionId: "s1", role: "agent", cwd: "/repo", autonomy: "auto" } as const;
    expect(SessionOptions.parse(base).ownBranch).toBeUndefined();
    const opts = SessionOptions.parse({ ...base, ownBranch: "codefactory/fix-login-ab12" });
    expect(SessionOptions.parse(JSON.parse(JSON.stringify(opts)))).toEqual(opts);
    expect(opts.ownBranch).toBe("codefactory/fix-login-ab12");
    expect(SessionOptions.safeParse({ ...base, ownBranch: "" }).success).toBe(false);
  });

  it("round-trips CodeFactory's home for the credential-file rule, and leaves it out by default", () => {
    const base = { sessionId: "s1", role: "agent", cwd: "/repo", autonomy: "full" } as const;
    expect(SessionOptions.parse(base).codefactoryHome).toBeUndefined();
    const opts = SessionOptions.parse({ ...base, codefactoryHome: "/home/me/.codefactory" });
    expect(SessionOptions.parse(JSON.parse(JSON.stringify(opts)))).toEqual(opts);
    expect(opts.codefactoryHome).toBe("/home/me/.codefactory");
    expect(SessionOptions.safeParse({ ...base, codefactoryHome: "" }).success).toBe(false);
    expect(CODEFACTORY_CREDENTIAL_FILES).toEqual([
      "install-token",
      "runner/runner.json",
      "remote-access.json",
    ]);
    // Copies of a damaged file are named with it; the policy guards credential copies by it.
    expect(INVALID_COPY_SUFFIX).toBe(".invalid-");
    // Sessions' MCP configs (bearer tokens) sit in the runner's own folder, guarded as a whole.
    expect(CODEFACTORY_MCP_CONFIG_DIR).toBe("runner/mcp");
  });

  it("round-trips the session's own artifacts folder, and leaves it out by default", () => {
    const base = { sessionId: "s1", role: "agent", cwd: "/repo", autonomy: "auto" } as const;
    expect(SessionOptions.parse(base).artifactsDir).toBeUndefined();
    const opts = SessionOptions.parse({
      ...base,
      artifactsDir: "/home/me/.codefactory/artifacts/s1",
    });
    expect(SessionOptions.parse(JSON.parse(JSON.stringify(opts)))).toEqual(opts);
    expect(opts.artifactsDir).toBe("/home/me/.codefactory/artifacts/s1");
    expect(SessionOptions.safeParse({ ...base, artifactsDir: "" }).success).toBe(false);
  });

  it("treats the readOnly capability as optional", () => {
    const caps = {
      resume: true,
      steer: false,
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
    expect(ProviderCapabilities.parse(caps).readOnly).toBeUndefined();
    const withFlag = ProviderCapabilities.parse({ ...caps, readOnly: true });
    expect(ProviderCapabilities.parse(JSON.parse(JSON.stringify(withFlag)))).toEqual(withFlag);
  });
});
