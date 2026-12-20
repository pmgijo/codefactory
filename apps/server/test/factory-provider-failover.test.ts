import { type AgentEvent, agentEventToNewEvent } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { FactoryFailover } from "../src/services/factory/sessions";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

// A factory builder on Claude stopped at Reproduce when the model gateway rejected its key: the
// item waited for Claude however long it took, and said only that the builder session failed.
// With the failover switch on, the work moves to a provider that can run, and the reason says
// what stopped it.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, backlogItem } = factorySteps(() => env);

/** What the factory is told of failover, with what it reported back. */
function failover(on = true) {
  const busy = new Set<string>();
  const signins: string[] = [];
  const port: FactoryFailover = {
    enabled: () => on,
    busy: (id) => busy.has(id),
    signinFailed: (provider) => signins.push(provider),
  };
  return { port, busy, signins };
}

/** Claude builds, with Copilot beside it. */
function setup(port?: FactoryFailover): void {
  env = createFactoryEnv({ providers: ["claude", "copilot"], failover: port });
  enable("software_factory", { tuning: { builderProvider: "claude" } });
}

/** The session's root turn fails because the gateway rejected the key. */
function keyRejected(sessionId: string): void {
  const threadId = `t-${sessionId.slice(0, 8)}`;
  const events: AgentEvent[] = [
    { type: "thread.started", thread: { id: threadId } } as AgentEvent,
    { type: "turn.started", threadId, turnId: "u1" },
    {
      type: "turn.failed",
      threadId,
      turnId: "u1",
      error: { kind: "auth", message: "API Error: 401 Invalid API key.\nPlease check your key" },
    },
  ];
  env.store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
}

/** A feature whose builder on Claude has started; returns the item's id and its builder. */
async function building(): Promise<{ id: string; builder: string }> {
  const created = backlogItem("Add a counter", 7);
  await tick();
  const builder = item(created.id).builderSessionId as string;
  expect(env.repo.get(builder).provider).toBe("claude");
  return { id: created.id, builder };
}

describe("a factory builder whose provider rejects its key", () => {
  it("says why the step stopped, and moves the work to Copilot", async () => {
    const f = failover();
    setup(f.port);
    const { id, builder } = await building();
    keyRejected(builder);
    await tick();
    expect(item(id).stage).toBe("failed");
    // The test runner names providers by their ids.
    expect(item(id).reason).toBe(
      "The builder session failed without a pull request: claude is not signed in (API Error: 401 Invalid API key)",
    );
    expect(f.signins).toEqual(["claude"]);
    await tick();
    await tick();
    const next = item(id).builderSessionId;
    expect(next).not.toBe(builder);
    expect(next && env.repo.get(next).provider).toBe("copilot");
  });

  it("waits while failover reloads the key", async () => {
    const f = failover();
    setup(f.port);
    const { id, builder } = await building();
    f.busy.add(builder);
    keyRejected(builder);
    await tick();
    expect(item(id).stage).toBe("building");
    expect(f.signins).toEqual([]);
  });

  it("waits for its provider while the switch is off", async () => {
    setup(failover(false).port);
    const { id, builder } = await building();
    keyRejected(builder);
    await tick();
    await tick();
    await tick();
    expect(item(id).stage).toBe("failed");
    expect(item(id).builderSessionId).toBe(builder);
  });

  it("waits for its provider in a project whose sessions run in containers", async () => {
    setup(failover().port);
    const { id, builder } = await building();
    env.updateProject({ execution: { ...env.project.execution, backend: "docker" } });
    keyRejected(builder);
    await tick();
    await tick();
    await tick();
    expect(item(id).stage).toBe("failed");
    expect(item(id).builderSessionId).toBe(builder);
  });
});
