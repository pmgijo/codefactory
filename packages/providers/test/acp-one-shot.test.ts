import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AcpUtilityModel } from "../src/acp/one-shot";
import { chunk, fakeAcp, fakeAgent } from "./support/fake-acp";

/**
 * A one-shot on an ACP agent answers its prompt. Regression: the guard that closes an agent left
 * starting after a stop ran before the one-shot noted the agent as started, so every one-shot
 * was closed at start and never got its answer.
 */

const acp = fakeAcp();
const saved = { ...process.env };
beforeEach(() => {
  const opts = acp.options([chunk("Hello from "), chunk("the agent")]);
  Object.assign(process.env, opts.env);
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
});

const model = () =>
  new AcpUtilityModel({
    providerId: "fake-acp",
    label: "Fake ACP",
    args: ["acp"],
    executable: async () => fakeAgent,
  });

describe("ACP one-shot", () => {
  it("keeps the agent open through its prompt and answers its text", async () => {
    const text = await model().runOneShot({ prompt: "Say hello", timeoutMs: 20_000 });
    expect(text).toBe("Hello from the agent");
    expect(acp.logged("session/prompt")).toHaveLength(1);
  });

  it("stops while the agent is starting, and never sends the prompt", async () => {
    // The agent answers its handshake only once the gate file exists, like a CLI slow to start.
    const gate = join(acp.dir, "gate");
    Object.assign(process.env, { FAKE_ACP_HOLD: "initialize", FAKE_ACP_GATE: gate });
    const ctl = new AbortController();
    const running = model().runOneShot({ prompt: "Say hello", signal: ctl.signal });
    const deadline = Date.now() + 20_000;
    while (acp.logged("initialize").length === 0) {
      if (Date.now() > deadline) throw new Error("the agent never started");
      await new Promise((r) => setTimeout(r, 20));
    }
    ctl.abort(new Error("stopped"));
    await expect(running).rejects.toThrow("stopped");
    // Once it is up it is closed, with no prompt sent.
    writeFileSync(gate, "");
    await new Promise((r) => setTimeout(r, 200));
    expect(acp.logged("session/prompt")).toHaveLength(0);
  });
});
