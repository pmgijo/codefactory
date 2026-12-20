import { type AgentEvent, agentEventToNewEvent } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { AT_USAGE_LIMIT } from "../src/services/factory/availability";
import type { FactoryFailover } from "../src/services/factory/sessions";
import { ProviderHealth } from "../src/services/providers/failover-health";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

// Factory item LCO-1090, as it happened: Claude's builder hit the model gateway's budget (412,
// no reset time). The item sat idle, then failed; the Assistant stopped the run that had moved to
// Copilot; and after a fixed 30 minutes new work went back to Claude and failed again. With
// failover on, the whole path now needs nobody: the work moves to Copilot at once, stays there,
// and Claude is tried again three hours later each time it is still out.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, enable, backlogItem } = factorySteps(() => env);
const MIN = 60_000;

const limits = new ProviderHealth({
  enabled: () => true,
  check: async () => true,
  now: () => Date.now() + (env?.clock.offsetMs ?? 0),
});
afterEach(() => limits.stop());
const failover: FactoryFailover = {
  enabled: () => true,
  busy: () => false,
  signinFailed: () => undefined,
  limits,
};

/** The session's root turn fails at the gateway's budget, which gives no reset time. */
function budgetExhausted(sessionId: string, turnId = "u1"): void {
  const threadId = `t-${sessionId.slice(0, 8)}`;
  const events: AgentEvent[] = [
    { type: "thread.started", thread: { id: threadId } } as AgentEvent,
    { type: "turn.started", threadId, turnId },
    {
      type: "turn.failed",
      threadId,
      turnId,
      error: { kind: "usage_limit", message: "API Error: 412 Budget exhausted" },
    },
  ];
  env.store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
}

const providerOf = (sessionId: string | null) =>
  sessionId ? env.repo.get(sessionId).provider : null;

describe("Claude's builder hits the gateway's budget (LCO-1090)", () => {
  it("moves the work to Copilot by itself, keeps it there, and tries Claude again later", async () => {
    env = createFactoryEnv({
      providers: ["claude", "copilot"],
      failover,
      limits: { maxConcurrentSessions: 4 },
    });
    enable("software_factory", { tuning: { builderProvider: "claude" } });
    const first = backlogItem("Add a counter", 7);
    await tick();
    const claudeBuilder = item(first.id).builderSessionId as string;
    expect(providerOf(claudeBuilder)).toBe("claude");

    // The budget runs out: the session is left idle, waiting for a reset that never comes.
    budgetExhausted(claudeBuilder);
    expect(env.repo.get(claudeBuilder).status).toBe("idle");
    await tick();
    expect(item(first.id).reason).toMatch(/claude is at its usage limit \(API Error: 412/);
    expect(env.factory.providerRunnable("claude")).toMatchObject({ reason: AT_USAGE_LIMIT });

    // No Retry, no restart: the next ticks start it again on Copilot.
    await tick();
    await tick();
    const copilotBuilder = item(first.id).builderSessionId;
    expect(providerOf(copilotBuilder)).toBe("copilot");
    expect(item(first.id).stage).toBe("building");

    // Three hours on (no probe here), Claude is tried again for new work, still out of budget.
    later(3 * 60 * MIN + MIN);
    const second = backlogItem("Add a timer", 8);
    await tick();
    const retried = item(second.id).builderSessionId as string;
    expect(providerOf(retried)).toBe("claude");
    budgetExhausted(retried);
    await tick();
    // Claude waits three hours again, and the work moves to Copilot again.
    const until = Date.parse(env.factory.providerRunnable("claude").until ?? "");
    expect(until - Date.now()).toBeGreaterThan(2 * 60 * MIN);
    await tick();
    await tick();
    expect(providerOf(item(second.id).builderSessionId)).toBe("copilot");
  });
});
