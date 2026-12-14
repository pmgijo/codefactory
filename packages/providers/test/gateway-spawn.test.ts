import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GatewayConfig, SessionOptions } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClineAdapter } from "../src/cline";
import { CopilotAdapter } from "../src/copilot";
import type { ResolvedCommand } from "../src/util/exec";

/**
 * The gateway has to reach the agent's process, not only be computed. This starts the real Copilot
 * and Cline adapters on a script that writes its environment to a file and exits, then reads it.
 */
const KEY = "pk-live-0123456789abcdef";
const gateway: GatewayConfig = {
  kind: "portkey",
  url: "https://gw.corp.example/v1",
  apiKey: KEY,
  providerSlug: "@openai-prod",
  model: "gpt-4o",
};

const session = (extra: Partial<SessionOptions> = {}): SessionOptions => ({
  sessionId: "s1",
  role: "agent",
  cwd: tmpdir(),
  autonomy: "auto",
  mcpServers: [],
  additionalDirectories: [],
  planMode: false,
  ...extra,
});

let dir: string;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-gateway-spawn-"));
  for (const name of ["COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL"]) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  saved.clear();
});

function dumpScript(): { exe: ResolvedCommand; read: () => Record<string, string | undefined> } {
  const out = join(dir, "env.json");
  const script = join(dir, "dump-env.mjs");
  writeFileSync(
    script,
    [
      `import { writeFileSync } from "node:fs";`,
      `writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env));`,
    ].join("\n"),
  );
  return {
    exe: { kind: "node-script", path: process.execPath, script },
    read: () => JSON.parse(readFileSync(out, "utf8")) as Record<string, string | undefined>,
  };
}

type Adapter = new (options: {
  executable: ResolvedCommand;
}) => {
  openSession(opts: SessionOptions): Promise<unknown>;
  capabilities(): { gateway?: boolean };
};

async function envOf(Adapter: Adapter, opts: SessionOptions) {
  const { exe, read } = dumpScript();
  await expect(new Adapter({ executable: exe }).openSession(opts)).rejects.toThrow();
  return read();
}

describe("the gateway reaches the agent's process", () => {
  it("Copilot keeps its own GitHub sign-in, so it never gets the key", async () => {
    const env = await envOf(CopilotAdapter, session({ gateway }));
    expect(JSON.stringify(env)).not.toContain(KEY);
    expect(env).not.toHaveProperty("COPILOT_PROVIDER_BASE_URL");
    expect(env).not.toHaveProperty("COPILOT_PROVIDER_API_KEY");
    expect(env).not.toHaveProperty("COPILOT_MODEL");
    expect(new CopilotAdapter().capabilities().gateway).toBeUndefined();
  });

  it("Cline can't be pointed at a gateway, so it never gets the key", async () => {
    const env = await envOf(ClineAdapter, session({ gateway }));
    expect(JSON.stringify(env)).not.toContain(KEY);
    expect(env).not.toHaveProperty("COPILOT_PROVIDER_BASE_URL");
    expect(new ClineAdapter().capabilities().gateway).toBeUndefined();
  });
});
