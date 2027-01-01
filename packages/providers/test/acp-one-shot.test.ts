import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AcpUtilityModel } from "../src/acp/one-shot";
import { chunk, fakeAcp, fakeAgent } from "./support/fake-acp";

/**
 * A one-shot on an ACP agent answers its prompt, and only its reply is the answer. Regression: the
 * guard that closes an agent left starting after a stop ran before the one-shot noted the agent as
 * started, so every one-shot was closed at start and never got its answer.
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

  it("answers from the agent it started, leaving out what it said before the prompt", async () => {
    process.env.FAKE_ACP_NOTICE = "Warning: a connector could not start.";
    const text = await model().runOneShot({ prompt: "Say hello", timeoutMs: 20_000 });
    expect(text).toBe("Hello from the agent");
  });
});
