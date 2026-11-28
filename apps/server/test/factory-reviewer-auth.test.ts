import { type AgentEvent, agentEventToNewEvent } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

// Issue #218: with one provider at its limit, the reviewer fell back to another whose login had
// expired. Its turn failed with `Request failed: 401`, which counted as an ordinary reviewer
// failure, so the next reviewer started on the same signed-out provider again.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, later, enable, backlogItem, openPr } = factorySteps(() => env);

const HOUR = 60 * 60_000;

/** Let the background provider detection a tick started finish. */
const settle = () => new Promise((r) => setImmediate(r));

/** A feature under review: Claude built it, Cline is at its weekly limit. */
async function underReview(): Promise<string> {
  env = createFactoryEnv({ providers: ["claude", "cline", "copilot"] });
  enable("software_factory");
  const created = backlogItem();
  await tick();
  env.rateLimits.push({
    provider: "cline",
    status: "limited",
    resetsAt: new Date(env.now().getTime() + 30 * HOUR).toISOString(),
    observedAt: env.now().toISOString(),
  });
  await openPr(created.id);
  await tick();
  expect(item(created.id).stage).toBe("verifying");
  return created.id;
}

/** The session's root turn fails because its login expired. */
function turnNeedsSignIn(sessionId: string, message: string): void {
  const threadId = `t-${sessionId.slice(0, 8)}`;
  const events: AgentEvent[] = [
    { type: "thread.started", thread: { id: threadId } } as AgentEvent,
    { type: "turn.started", threadId, turnId: "u1" },
    { type: "turn.failed", threadId, turnId: "u1", error: { message, kind: "auth" } },
  ];
  env.store.append(events.map((e) => agentEventToNewEvent(sessionId, e)));
}

describe("factory reviewer on a provider whose sign-in expired", () => {
  it("restarts the review on another provider after `Request failed: 401`", async () => {
    const id = await underReview();
    const first = item(id).reviewerSessionId as string;
    expect(item(id).reviewerProvider).toBe("copilot");

    turnNeedsSignIn(first, "Request failed: 401");
    await tick();
    const note = item(id).note;
    await tick();
    const current = item(id);
    expect(current.reviewerSessionId).not.toBe(first);
    // A provider failure, not a dead reviewer: Copilot is skipped, the review moves to Claude,
    // and neither a reviewer restart nor a revise round is used.
    expect({
      note,
      stage: current.stage,
      reviewerProvider: current.reviewerProvider,
      skipsCopilot: Boolean(current.nudges.reviewer_skip_copilot),
      reviewerFailed: current.nudges.reviewer_failed_1 ?? null,
      attempts: current.attempts,
    }).toEqual({
      note: expect.stringMatching(/^The reviewer stopped: copilot is not signed in/),
      stage: "verifying",
      reviewerProvider: "claude",
      skipsCopilot: true,
      reviewerFailed: null,
      attempts: 0,
    });
  });

  it("keeps reviews off the provider until its login changes (#342)", async () => {
    const id = await underReview();
    turnNeedsSignIn(item(id).reviewerSessionId as string, "Request failed: 401");
    await tick();
    await tick();
    expect(item(id).reviewerProvider).toBe("claude");

    // The Claude reviewer dies for another reason: its replacement still avoids Copilot.
    await env.setStatus(item(id).reviewerSessionId as string, "failed");
    await tick();
    await tick();
    expect(item(id).nudges.reviewer_failed_1).toBeDefined();
    expect(item(id).reviewerProvider).toBe("claude");

    // An expired login doesn't fix itself on a timer: well past the half hour, still Claude.
    later(31 * 60_000);
    await tick();
    await settle();
    await env.setStatus(item(id).reviewerSessionId as string, "failed");
    await tick();
    await tick();
    expect(item(id).nudges.reviewer_failed_2).toBeDefined();
    expect(item(id).reviewerProvider).toBe("claude");

    // Detection reports a different login (the user signed in again): Copilot is tried again.
    env.detected.copilot = { account: "octocat" };
    later(6 * 60_000);
    await tick();
    await settle();
    await env.setStatus(item(id).reviewerSessionId as string, "failed");
    await tick();
    await tick();
    expect(item(id).nudges.reviewer_failed_3).toBeDefined();
    expect(item(id).reviewerProvider).toBe("copilot");
  });
});
