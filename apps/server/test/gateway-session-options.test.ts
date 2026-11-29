import { describe, expect, it } from "vitest";
import { type LauncherDeps, SessionLauncher } from "../src/services/sessions/launcher";
import { sampleSession } from "./helpers";

const gateway = {
  kind: "portkey" as const,
  url: "https://gw.corp.example",
  apiKey: "pk-secret-123",
  providerSlug: "@anthropic-prod",
};

function launcher(resolved?: typeof gateway) {
  const asked: string[] = [];
  const instance = new SessionLauncher({
    runner: { mcpProxyUrl: () => null },
    projects: { get: () => null },
    home: "/tmp/codefactory-home",
    ...(resolved
      ? {
          gateway: async (id: string) => {
            asked.push(id);
            return resolved;
          },
        }
      : {}),
  } as unknown as LauncherDeps);
  return { instance, asked };
}

describe("the gateway in a session's start options", () => {
  it("is absent without a gateway, so a session starts exactly as before", () => {
    const { instance } = launcher();
    const options = instance.sessionOptions({ ...sampleSession, projectId: null });
    expect(options).not.toHaveProperty("gateway");
    expect(JSON.stringify(options)).not.toContain("portkey");
  });

  it("carries the gateway when one is given, and keeps the rest of the options", () => {
    const { instance } = launcher(gateway);
    const options = instance.sessionOptions({ ...sampleSession, projectId: null }, null, gateway);
    expect(options.gateway).toEqual(gateway);
    expect(options.sessionId).toBe(sampleSession.id);
    expect(options.cwd).toBe(sampleSession.cwd);
  });
});
